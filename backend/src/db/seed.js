import bcrypt from 'bcryptjs';
import { createDatabase, seedDefaultCategoriesForUser } from './database.js';
import { createSplitExpenseRecord } from '../services/splitService.js';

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
    const [txCount, nwCount] = await Promise.all([
      db.get('SELECT COUNT(*) AS c FROM personal_transactions WHERE user_id = ?', existing.id),
      db.get('SELECT COUNT(*) AS c FROM net_worth_items WHERE user_id = ?', existing.id),
    ]);
    if (Number(txCount?.c || 0) > 0 && Number(nwCount?.c || 0) > 0) {
      return existing;
    }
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
  const [priyaRes, rohanRes, mayaRes] = await Promise.all([
    insertUser('Priya Patel', 'priya@splitsync.demo'),
    insertUser('Rohan Verma', 'rohan@splitsync.demo'),
    insertUser('Maya Nair', 'maya@splitsync.demo'),
  ]);
  const priyaId = Number(priyaRes.lastInsertRowid);
  const rohanId = Number(rohanRes.lastInsertRowid);
  const mayaId = Number(mayaRes.lastInsertRowid);

  await Promise.all([
    seedDefaultCategoriesForUser(db, alexId),
    seedDefaultCategoriesForUser(db, priyaId),
    seedDefaultCategoriesForUser(db, rohanId),
    seedDefaultCategoriesForUser(db, mayaId),
  ]);

  const friendPairs = [
    [alexId, priyaId],
    [priyaId, alexId],
    [alexId, rohanId],
    [rohanId, alexId],
    [alexId, mayaId],
    [mayaId, alexId],
  ];
  await db.run(
    `INSERT INTO friendships (user_id, friend_id)
     VALUES ${friendPairs.map(() => '(?, ?)').join(', ')}
     ON CONFLICT DO NOTHING`,
    ...friendPairs.flat()
  );

  const catRows = await db.all('SELECT id, name FROM categories WHERE user_id = ?', alexId);
  const catMap = new Map(catRows.map((c) => [c.name, c.id]));
  const getCatId = (name) => catMap.get(name) || null;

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

  await db.run(
    `INSERT INTO personal_transactions (user_id, category_id, type, amount_cents, description, transaction_date, notes)
     VALUES ${txRows.map(() => '(?, ?, ?, ?, ?, ?, ?)').join(', ')}`,
    ...txRows.flatMap(([type, cents, desc, date, catName, notes]) => [
      alexId,
      getCatId(catName),
      type,
      cents,
      desc,
      date,
      notes,
    ])
  );

  const budgetTargets = [
    ['Food & Dining', 800000],
    ['Groceries', 700000],
    ['Transport', 400000],
    ['Shopping', 500000],
    ['Housing & Rent', 2300000],
  ];
  await db.run(
    `INSERT INTO budgets (user_id, category_id, month, limit_cents)
     VALUES ${budgetTargets.map(() => '(?, ?, ?, ?)').join(', ')}
     ON CONFLICT (user_id, category_id, month) DO NOTHING`,
    ...budgetTargets.flatMap(([catName, limitCents]) => [
      alexId,
      getCatId(catName),
      currentMonth,
      limitCents,
    ])
  );

  const [goaGroupRes, flatGroupRes] = await Promise.all([
    db.run(
      "INSERT INTO groups (name, type, created_by) VALUES ('Goa Weekend Trip', 'trip', ?)",
      alexId
    ),
    db.run(
      "INSERT INTO groups (name, type, created_by) VALUES ('Indiranagar Flat', 'home', ?)",
      alexId
    ),
  ]);
  const goaGroupId = Number(goaGroupRes.lastInsertRowid);
  const flatGroupId = Number(flatGroupRes.lastInsertRowid);

  const memberPairs = [
    [goaGroupId, alexId],
    [goaGroupId, priyaId],
    [goaGroupId, rohanId],
    [goaGroupId, mayaId],
    [flatGroupId, alexId],
    [flatGroupId, rohanId],
  ];
  await db.run(
    `INSERT INTO group_members (group_id, user_id)
     VALUES ${memberPairs.map(() => '(?, ?)').join(', ')}
     ON CONFLICT DO NOTHING`,
    ...memberPairs.flat()
  );

  const holdings = [
    ['HDFC Savings Account', 'cash', 18500000, null, null, 'Primary liquid bank balance'],
    ['Emergency Cash & Wallet', 'cash', 2500000, null, null, 'Liquid reserve'],
    ['Nifty 50 Index Mutual Fund', 'investment', 42000000, 1850, 'units', 'Long-term SIP'],
    ['Equity Stocks Portfolio', 'investment', 21500000, null, null, 'Direct equities'],
    ['24K Gold Coin & Bullion', 'precious_metal', 19500000, 25, 'g', '999.9 purity gold'],
    ['Silver Bars', 'precious_metal', 2200000, 250, 'g', 'Physical silver'],
  ];

  const splitSeeds = [
    {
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
    },
    {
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
    },
    {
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
    },
    {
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
    },
    {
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
    },
  ];

  for (const seedSplit of splitSeeds) {
    await createSplitExpenseRecord(db, seedSplit);
  }

  await db.run(
    `INSERT INTO net_worth_items (user_id, name, asset_class, amount_cents, quantity, unit, notes)
     VALUES ${holdings.map(() => '(?, ?, ?, ?, ?, ?, ?)').join(', ')}`,
    ...holdings.flatMap(([name, assetClass, cents, qty, unit, notes]) => [
      alexId,
      name,
      assetClass,
      cents,
      qty,
      unit,
      notes,
    ])
  );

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
