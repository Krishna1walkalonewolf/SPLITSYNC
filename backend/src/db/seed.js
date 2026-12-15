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
  const demoEmail = 'alex@splitsync.demo';
  const existing = db
    .prepare('SELECT id, name, email, currency, is_claimed, created_at FROM users WHERE email = ?')
    .get(demoEmail);

  if (existing && existing.is_claimed) {
    return existing;
  }

  const passwordHash = await bcrypt.hash('demo1234', 10);

  const insertUser = db.prepare(
    'INSERT INTO users (name, email, password_hash, is_claimed, currency) VALUES (?, ?, ?, 1, ?)'
  );

  const alexId = Number(insertUser.run('Alex Sharma', demoEmail, passwordHash, 'INR').lastInsertRowid);
  const priyaId = Number(insertUser.run('Priya Patel', 'priya@splitsync.demo', passwordHash, 'INR').lastInsertRowid);
  const rohanId = Number(insertUser.run('Rohan Verma', 'rohan@splitsync.demo', passwordHash, 'INR').lastInsertRowid);
  const mayaId = Number(insertUser.run('Maya Nair', 'maya@splitsync.demo', passwordHash, 'INR').lastInsertRowid);

  for (const uid of [alexId, priyaId, rohanId, mayaId]) {
    seedDefaultCategoriesForUser(db, uid);
  }

  ensureSymmetricFriendship(db, alexId, priyaId);
  ensureSymmetricFriendship(db, alexId, rohanId);
  ensureSymmetricFriendship(db, alexId, mayaId);

  const getCatId = (name) =>
    db
      .prepare('SELECT id FROM categories WHERE user_id = ? AND name = ?')
      .get(alexId, name)?.id || null;

  const insertTx = db.prepare(
    `INSERT INTO personal_transactions (user_id, category_id, type, amount_cents, description, transaction_date, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );

  // Personal income & expenses across last 3 months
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
    // Prior months for trend chart
    ['income', 8500000, 'Monthly Salary', monthOffset(1, 1), 'Salary', ''],
    ['expense', 2200000, 'Apartment Rent', monthOffset(1, 2), 'Housing & Rent', ''],
    ['expense', 950000, 'Groceries & Dining', monthOffset(1, 14), 'Food & Dining', ''],
    ['expense', 640000, 'Flight Booking', monthOffset(1, 19), 'Travel', ''],
    ['income', 8200000, 'Monthly Salary', monthOffset(2, 1), 'Salary', ''],
    ['expense', 2200000, 'Apartment Rent', monthOffset(2, 2), 'Housing & Rent', ''],
    ['expense', 1120000, 'Household & Shopping', monthOffset(2, 16), 'Shopping', ''],
  ];

  for (const [type, cents, desc, date, catName, notes] of txRows) {
    insertTx.run(alexId, getCatId(catName), type, cents, desc, date, notes);
  }

  // Monthly budgets for current month
  const budgetInsert = db.prepare(
    'INSERT OR IGNORE INTO budgets (user_id, category_id, month, limit_cents) VALUES (?, ?, ?, ?)'
  );
  budgetInsert.run(alexId, getCatId('Food & Dining'), currentMonth, 800000);
  budgetInsert.run(alexId, getCatId('Groceries'), currentMonth, 700000);
  budgetInsert.run(alexId, getCatId('Transport'), currentMonth, 400000);
  budgetInsert.run(alexId, getCatId('Shopping'), currentMonth, 500000);
  budgetInsert.run(alexId, getCatId('Housing & Rent'), currentMonth, 2300000);

  // Groups
  const goaGroupId = Number(
    db.prepare("INSERT INTO groups (name, type, created_by) VALUES ('Goa Weekend Trip', 'trip', ?)").run(alexId)
      .lastInsertRowid
  );
  const flatGroupId = Number(
    db.prepare("INSERT INTO groups (name, type, created_by) VALUES ('Indiranagar Flat', 'home', ?)").run(alexId)
      .lastInsertRowid
  );

  const addMember = db.prepare('INSERT OR IGNORE INTO group_members (group_id, user_id) VALUES (?, ?)');
  for (const uid of [alexId, priyaId, rohanId, mayaId]) {
    addMember.run(goaGroupId, uid);
  }
  for (const uid of [alexId, rohanId]) {
    addMember.run(flatGroupId, uid);
  }

  // Goa Trip Split Expenses
  createSplitExpenseRecord(db, {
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

  createSplitExpenseRecord(db, {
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

  createSplitExpenseRecord(db, {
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

  // Flatmates expense
  createSplitExpenseRecord(db, {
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

  // Direct 1-on-1 expense with Maya
  createSplitExpenseRecord(db, {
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

  // Net worth holdings (cash, investments, precious metals)
  const insertNetWorth = db.prepare(
    `INSERT INTO net_worth_items (user_id, name, asset_class, amount_cents, quantity, unit, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  insertNetWorth.run(alexId, 'HDFC Savings Account', 'cash', 18500000, null, null, 'Primary liquid bank balance');
  insertNetWorth.run(alexId, 'Emergency Cash & Wallet', 'cash', 2500000, null, null, 'Liquid reserve');
  insertNetWorth.run(alexId, 'Nifty 50 Index Mutual Fund', 'investment', 42000000, 1850, 'units', 'Long-term SIP');
  insertNetWorth.run(alexId, 'Equity Stocks Portfolio', 'investment', 21500000, null, null, 'Direct equities');
  insertNetWorth.run(alexId, '24K Gold Coin & Bullion', 'precious_metal', 19500000, 25, 'g', '999.9 purity gold');
  insertNetWorth.run(alexId, 'Silver Bars', 'precious_metal', 2200000, 250, 'g', 'Physical silver');

  return db
    .prepare('SELECT id, name, email, currency, is_claimed, created_at FROM users WHERE id = ?')
    .get(alexId);
}

// Allow running via `npm run seed`
if (process.argv[1] && process.argv[1].endsWith('seed.js')) {
  const db = createDatabase();
  const user = await ensureDemoUser(db);
  console.log('Seeded demo user:', user.email, '(password: demo1234)');
  db.close();
}
