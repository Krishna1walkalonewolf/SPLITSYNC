import bcrypt from 'bcryptjs';
import { createDatabase, seedDefaultCategoriesForUser } from './database.js';
import { createSplitExpenseRecord, ensureSymmetricFriendship } from '../services/splitService.js';

function monthOffset(monthsBack, day = 15) {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - monthsBack);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export async function ensureDemoUser(db) {
  await db.ready;
  const demoEmail = 'alex@splitsync.demo';
  const existing = await db.get(
    'SELECT id, name, email, phone, currency, is_claimed, created_at FROM users WHERE LOWER(email) = LOWER(?)',
    demoEmail
  );

  if (existing && existing.is_claimed) {
    const txCount = await db.get(
      'SELECT COUNT(*) AS c FROM personal_transactions WHERE user_id = ?',
      existing.id
    );
    if (Number(txCount?.c || 0) > 0) {
      return existing;
    }
    // Clean up an incomplete demo seed (e.g. if an earlier cold-start timed out mid-seed)
    await db.run(
      "DELETE FROM users WHERE LOWER(email) IN ('alex@splitsync.demo', 'priya@splitsync.demo', 'rohan@splitsync.demo', 'maya@splitsync.demo')"
    );
  }

  const passwordHash = await bcrypt.hash('demo1234', 10);

  const insertUser = (name, email) =>
    db.run(
      'INSERT INTO users (name, email, password_hash, is_claimed, currency) VALUES (?, ?, ?, 1, ?)',
      name,
      email,
      passwordHash,
      'INR'
    );

  const alexId = Number((await insertUser('Alex Sharma', demoEmail)).lastInsertRowid);
  const priyaId = Number((await insertUser('Priya Patel', 'priya@splitsync.demo')).lastInsertRowid);
  const rohanId = Number((await insertUser('Rohan Verma', 'rohan@splitsync.demo')).lastInsertRowid);
  const mayaId = Number((await insertUser('Maya Nair', 'maya@splitsync.demo')).lastInsertRowid);

  for (const uid of [alexId, priyaId, rohanId, mayaId]) {
    await seedDefaultCategoriesForUser(db, uid);
  }

  await ensureSymmetricFriendship(db, alexId, priyaId);
  await ensureSymmetricFriendship(db, alexId, rohanId);
  await ensureSymmetricFriendship(db, alexId, mayaId);

  const getCatId = async (name) => {
    const row = await db.get(
      'SELECT id FROM categories WHERE user_id = ? AND name = ?',
      alexId,
      name
    );
    return row?.id || null;
  };

  const currentMonth = monthOffset(0, 1).slice(0, 7);
  const txRows = [
    ['income', 8500000, 'Monthly Salary', monthOffset(0, 1), 'Salary', 'Direct deposit'],
    ['income', 1450000, 'UI Consulting Sprint', monthOffset(0, 8), 'Freelance', 'Client milestone'],
    ['expense', 2200000, 'Apartment Rent', monthOffset(0, 2), 'Housing & Rent', 'Monthly rent'],
    ['expense', 485000, 'BigBasket Weekly Groceries', monthOffset(0, 5), 'Groceries', 'Household staples'],
    ['expense', 320000, 'Electricity & Fiber Internet', monthOffset(0, 6), 'Utilities', 'BESCOM + ACT'],
    ['expense', 185000, 'Metro & Uber Rides', monthOffset(0, 9), 'Transport', 'Commute'],
    ['expense', 240000, 'Pharmacy & Dental Checkup', monthOffset(0, 11), 'Health', 'Routine'],
    ['expense', 360000, 'Running Shoes', monthOffset(0, 12), 'Shopping', 'Sportswear'],
    ['income', 8500000, 'Monthly Salary', monthOffset(1, 1), 'Salary', ''],
    ['expense', 2200000, 'Apartment Rent', monthOffset(1, 2), 'Housing & Rent', ''],
    ['expense', 950000, 'Groceries & Dining', monthOffset(1, 14), 'Food & Dining', ''],
    ['expense', 640000, 'Flight Booking', monthOffset(1, 19), 'Travel', ''],
    ['income', 8200000, 'Monthly Salary', monthOffset(2, 1), 'Salary', ''],
    ['expense', 2200000, 'Apartment Rent', monthOffset(2, 2), 'Housing & Rent', ''],
    ['expense', 1120000, 'Household & Shopping', monthOffset(2, 16), 'Shopping', ''],
  ];

  for (const [type, cents, desc, date, catName, notes] of txRows) {
    await db.run(
      `INSERT INTO personal_transactions (user_id, category_id, type, amount_cents, description, transaction_date, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      alexId,
      await getCatId(catName),
      type,
      cents,
      desc,
      date,
      notes
    );
  }

  const budgetTargets = [
    ['Food & Dining', 800000],
    ['Groceries', 700000],
    ['Transport', 400000],
    ['Shopping', 500000],
    ['Housing & Rent', 2300000],
  ];
  for (const [catName, limitCents] of budgetTargets) {
    await db.run(
      `INSERT INTO budgets (user_id, category_id, month, limit_cents)
       VALUES (?, ?, ?, ?)
       ON CONFLICT (user_id, category_id, month) DO NOTHING`,
      alexId,
      await getCatId(catName),
      currentMonth,
      limitCents
    );
  }

  const goaGroupId = Number(
    (
      await db.run(
        "INSERT INTO groups (name, type, created_by) VALUES ('Goa Weekend Trip', 'trip', ?)",
        alexId
      )
    ).lastInsertRowid
  );
  const flatGroupId = Number(
    (
      await db.run(
        "INSERT INTO groups (name, type, created_by) VALUES ('Indiranagar Flat', 'home', ?)",
        alexId
      )
    ).lastInsertRowid
  );

  for (const uid of [alexId, priyaId, rohanId, mayaId]) {
    await db.run(
      'INSERT INTO group_members (group_id, user_id) VALUES (?, ?) ON CONFLICT DO NOTHING',
      goaGroupId,
      uid
    );
  }
  for (const uid of [alexId, rohanId]) {
    await db.run(
      'INSERT INTO group_members (group_id, user_id) VALUES (?, ?) ON CONFLICT DO NOTHING',
      flatGroupId,
      uid
    );
  }

  await createSplitExpenseRecord(db, {
    groupId: goaGroupId,
    description: 'Beachfront Villa (2 nights)',
    categoryName: 'Travel',
    amount: 16000,
    paidBy: alexId,
    splitType: 'equal',
    participants: [
      { userId: alexId },
      { userId: priyaId },
      { userId: rohanId },
      { userId: mayaId },
    ],
    expenseDate: monthOffset(0, 7),
    notes: 'Split 4 ways',
    createdBy: alexId,
    trackPersonalShare: true,
  });

  await createSplitExpenseRecord(db, {
    groupId: goaGroupId,
    description: 'Seafood Dinner at Britto’s',
    categoryName: 'Food & Dining',
    amount: 4200,
    paidBy: priyaId,
    splitType: 'equal',
    participants: [
      { userId: alexId },
      { userId: priyaId },
      { userId: rohanId },
      { userId: mayaId },
    ],
    expenseDate: monthOffset(0, 8),
    notes: 'Baga Beach dinner',
    createdBy: alexId,
    trackPersonalShare: true,
  });

  await createSplitExpenseRecord(db, {
    groupId: goaGroupId,
    description: 'Scooter Rentals & Fuel',
    categoryName: 'Transport',
    amount: 2400,
    paidBy: rohanId,
    splitType: 'shares',
    participants: [
      { userId: alexId, value: 1 },
      { userId: priyaId, value: 1 },
      { userId: rohanId, value: 1 },
      { userId: mayaId, value: 1 },
    ],
    expenseDate: monthOffset(0, 9),
    createdBy: alexId,
    trackPersonalShare: false,
  });

  await createSplitExpenseRecord(db, {
    groupId: flatGroupId,
    description: 'House Cook & Cleaning',
    categoryName: 'Housing & Rent',
    amount: 6000,
    paidBy: rohanId,
    splitType: 'percentage',
    participants: [
      { userId: alexId, value: 50 },
      { userId: rohanId, value: 50 },
    ],
    expenseDate: monthOffset(0, 4),
    createdBy: alexId,
    trackPersonalShare: true,
  });

  await createSplitExpenseRecord(db, {
    groupId: null,
    description: 'Concert Tickets',
    categoryName: 'Entertainment',
    amount: 3000,
    paidBy: alexId,
    splitType: 'equal',
    participants: [{ userId: alexId }, { userId: mayaId }],
    expenseDate: monthOffset(0, 10),
    createdBy: alexId,
    trackPersonalShare: true,
  });

  const holdings = [
    ['HDFC Savings Account', 'cash', 18500000, null, null, 'Primary liquid bank balance'],
    ['Emergency Cash & Wallet', 'cash', 2500000, null, null, 'Liquid reserve'],
    ['Nifty 50 Index Mutual Fund', 'investment', 42000000, 1850, 'units', 'Long-term SIP'],
    ['Equity Stocks Portfolio', 'investment', 21500000, null, null, 'Direct equities'],
    ['24K Gold Coin & Bullion', 'precious_metal', 19500000, 25, 'g', '999.9 purity gold'],
    ['Silver Bars', 'precious_metal', 2200000, 250, 'g', 'Physical silver'],
  ];
  for (const [name, assetClass, cents, qty, unit, notes] of holdings) {
    await db.run(
      `INSERT INTO net_worth_items (user_id, name, asset_class, amount_cents, quantity, unit, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      alexId,
      name,
      assetClass,
      cents,
      qty,
      unit,
      notes
    );
  }

  return db.get(
    'SELECT id, name, email, phone, currency, is_claimed, created_at FROM users WHERE id = ?',
    alexId
  );
}

if (process.argv[1] && process.argv[1].endsWith('seed.js')) {
  const db = createDatabase();
  const user = await ensureDemoUser(db);
  console.log('Seeded demo user:', user.email, '(password: demo1234)');
  await db.close();
}
