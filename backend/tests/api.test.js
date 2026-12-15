import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';

describe('SPLITSYNC API integration', () => {
  let app;
  let db;

  beforeEach(() => {
    ({ app, db } = createApp({ dbPath: ':memory:' }));
  });

  afterEach(() => {
    db.close();
  });

  it('registers users, handles personal transactions/budgets, and splits group expenses with debt simplification', async () => {
    // 1. Register Alice
    const regAlice = await request(app).post('/api/auth/register').send({
      name: 'Alice',
      email: 'alice@test.com',
      password: 'password123',
      currency: 'USD',
    });
    expect(regAlice.status).toBe(201);
    const aliceToken = regAlice.body.token;
    const aliceId = regAlice.body.user.id;

    // 2. Add income and personal expense
    const cats = await request(app)
      .get('/api/personal/categories')
      .set('Authorization', `Bearer ${aliceToken}`);
    const foodCat = cats.body.categories.find((c) => c.name === 'Food & Dining');
    const salaryCat = cats.body.categories.find((c) => c.name === 'Salary');

    const month = new Date().toISOString().slice(0, 7);
    const today = `${month}-10`;

    await request(app)
      .post('/api/personal/transactions')
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({
        type: 'income',
        amount: 3000,
        description: 'Paycheck',
        categoryId: salaryCat.id,
        transactionDate: today,
      })
      .expect(201);

    await request(app)
      .put('/api/personal/budgets')
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({ categoryId: foodCat.id, month, limitAmount: 200 })
      .expect(200);

    // 3. Create Splitwise group with invited Bob & Carol
    const grpRes = await request(app)
      .post('/api/groups')
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({
        name: 'Road Trip',
        type: 'trip',
        members: [
          { name: 'Bob', email: 'bob@test.com' },
          { name: 'Carol', email: 'carol@test.com' },
        ],
      })
      .expect(201);

    const groupId = grpRes.body.group.id;

    // 4. Add a split expense and sync Alice's share to her personal expenses
    await request(app)
      .post(`/api/groups/${groupId}/expenses`)
      .set('Authorization', `Bearer ${aliceToken}`)
      .send({
        description: 'Dinner on road',
        categoryName: 'Food & Dining',
        amount: 150,
        paidBy: aliceId,
        splitType: 'equal',
        expenseDate: today,
        trackPersonalShare: true,
      })
      .expect(201);

    // Verify Alice's personal expense + budget reflects her $50 share
    const summaryRes = await request(app)
      .get(`/api/personal/summary?month=${month}`)
      .set('Authorization', `Bearer ${aliceToken}`)
      .expect(200);

    expect(summaryRes.body.income).toBe(3000);
    expect(summaryRes.body.expense).toBe(50);
    expect(summaryRes.body.netSavings).toBe(2950);
    expect(summaryRes.body.splitwise.owedToYou).toBe(100);

    const budgetRes = await request(app)
      .get(`/api/personal/budgets?month=${month}`)
      .set('Authorization', `Bearer ${aliceToken}`)
      .expect(200);
    const foodBudget = budgetRes.body.budgets.find((b) => b.categoryId === foodCat.id);
    expect(foodBudget.spentAmount).toBe(50);
    expect(foodBudget.percentUsed).toBe(25);

    // 5. Bob registers with his invited email and claims his existing group balances!
    const regBob = await request(app)
      .post('/api/auth/register')
      .send({
        name: 'Bob',
        email: 'bob@test.com',
        password: 'password123',
      })
      .expect(201);
    const bobToken = regBob.body.token;
    const bobId = regBob.body.user.id;

    const bobGroups = await request(app)
      .get('/api/groups')
      .set('Authorization', `Bearer ${bobToken}`)
      .expect(200);
    expect(bobGroups.body.groups).toHaveLength(1);
    expect(bobGroups.body.groups[0].myNetAmount).toBe(-50);

    // 6. Bob settles up with Alice
    await request(app)
      .post(`/api/groups/${groupId}/settle`)
      .set('Authorization', `Bearer ${bobToken}`)
      .send({
        fromUserId: bobId,
        toUserId: aliceId,
        amount: 50,
        settledDate: today,
      })
      .expect(201);

    const groupDetail = await request(app)
      .get(`/api/groups/${groupId}`)
      .set('Authorization', `Bearer ${aliceToken}`)
      .expect(200);

    expect(groupDetail.body.simplifiedDebts).toHaveLength(1);
    expect(groupDetail.body.simplifiedDebts[0].amount).toBe(50);
  });

  it('supports 1-on-1 friend splits, settlements, and demo login', async () => {
    const demoRes = await request(app).post('/api/auth/demo').expect(200);
    const token = demoRes.body.token;
    expect(demoRes.body.user.email).toBe('alex@splitsync.demo');

    const friendsRes = await request(app)
      .get('/api/friends')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(friendsRes.body.friends.length).toBeGreaterThanOrEqual(3);

    const newFriendRes = await request(app)
      .post('/api/friends')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Sam', email: 'sam@test.com' })
      .expect(201);

    const samId = newFriendRes.body.friend.id;
    const today = new Date().toISOString().slice(0, 10);

    await request(app)
      .post(`/api/friends/${samId}/expenses`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        description: 'Coffee',
        amount: 20,
        splitType: 'equal',
        expenseDate: today,
      })
      .expect(201);

    let ledger = await request(app)
      .get(`/api/friends/${samId}/ledger`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(ledger.body.friend.netAmount).toBe(10);

    await request(app)
      .post(`/api/friends/${samId}/settle`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        direction: 'friend_paid',
        amount: 10,
        settledDate: today,
      })
      .expect(201);

    ledger = await request(app)
      .get(`/api/friends/${samId}/ledger`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(ledger.body.friend.netAmount).toBe(0);
  });

  it('tracks total net worth across cash, investments, precious metals, and liabilities', async () => {
    const reg = await request(app).post('/api/auth/register').send({
      name: 'Wealth User',
      email: 'wealth@test.com',
      password: 'password123',
      currency: 'INR',
    });
    const token = reg.body.token;

    await request(app)
      .post('/api/networth')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Checking Account', assetClass: 'cash', amount: 50000 })
      .expect(201);

    await request(app)
      .post('/api/networth')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Index ETF', assetClass: 'investment', amount: 150000, quantity: 100, unit: 'units' })
      .expect(201);

    const goldRes = await request(app)
      .post('/api/networth')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: '24K Gold', assetClass: 'precious_metal', amount: 80000, quantity: 10, unit: 'g' })
      .expect(201);

    await request(app)
      .post('/api/networth')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Credit Card', assetClass: 'liability', amount: 10000 })
      .expect(201);

    await request(app)
      .put(`/api/networth/${goldRes.body.item.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ amount: 85000 })
      .expect(200);

    const nwRes = await request(app)
      .get('/api/networth')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(nwRes.body.totals.cash).toBe(50000);
    expect(nwRes.body.totals.investments).toBe(150000);
    expect(nwRes.body.totals.preciousMetals).toBe(85000);
    expect(nwRes.body.totals.liabilities).toBe(10000);
    expect(nwRes.body.totals.grossAssets).toBe(285000);
    expect(nwRes.body.totals.totalNetWorth).toBe(275000);

    const sumRes = await request(app)
      .get('/api/personal/summary')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(sumRes.body.netWorth.totalNetWorth).toBe(275000);

    // Adding a personal expense deducts from cash & total net worth
    const today = new Date().toISOString().slice(0, 10);
    const expRes = await request(app)
      .post('/api/personal/transactions')
      .set('Authorization', `Bearer ${token}`)
      .send({
        type: 'expense',
        amount: 5000,
        description: 'Laptop accessories',
        transactionDate: today,
      })
      .expect(201);

    let afterExp = await request(app)
      .get('/api/networth')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(afterExp.body.totals.cash).toBe(45000);
    expect(afterExp.body.totals.totalNetWorth).toBe(270000);

    // Adding a Splitwise group expense paid by user (3000 total, 1500 share) with trackPersonalShare=true
    // deducts only their 1500 share from total net worth (no double counting)
    const grp = await request(app)
      .post('/api/groups')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Lunch', members: [{ name: 'Peer', email: 'peer@test.com' }] })
      .expect(201);

    await request(app)
      .post(`/api/groups/${grp.body.group.id}/expenses`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        description: 'Team lunch',
        amount: 3000,
        paidBy: reg.body.user.id,
        splitType: 'equal',
        expenseDate: today,
        trackPersonalShare: true,
      })
      .expect(201);

    afterExp = await request(app)
      .get('/api/networth')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(afterExp.body.totals.cash).toBe(42000); // 45000 - 3000 paid out of pocket
    expect(afterExp.body.totals.splitwiseNet).toBe(1500); // +1500 owed by Peer
    expect(afterExp.body.totals.totalNetWorth).toBe(268500); // 270000 - 1500 share

    // Deleting the personal expense restores the 5000
    await request(app)
      .delete(`/api/personal/transactions/${expRes.body.transaction.id}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    afterExp = await request(app)
      .get('/api/networth')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(afterExp.body.totals.totalNetWorth).toBe(273500);
  });

  it('allows editing group details and safely removing inactive members', async () => {
    const reg = await request(app).post('/api/auth/register').send({
      name: 'Krishna',
      email: 'krishna@test.com',
      password: 'password123',
      currency: 'INR',
    });
    expect(reg.status).toBe(201);
    const token = reg.body.token;
    const ownerId = reg.body.user.id;

    const createRes = await request(app)
      .post('/api/groups')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: '4stars',
        type: 'trip',
        members: [
          { name: 'Vedic', email: 'vedic@test.com' },
          { name: 'Temp Member', email: 'temp@test.com' },
        ],
      })
      .expect(201);

    const groupId = createRes.body.group.id;

    // Empty name is rejected
    await request(app)
      .patch(`/api/groups/${groupId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: '   ', type: 'home' })
      .expect(400);

    // Update name and type
    const updateRes = await request(app)
      .patch(`/api/groups/${groupId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Goa Villa 4Stars', type: 'home' })
      .expect(200);

    expect(updateRes.body.group.name).toBe('Goa Villa 4Stars');
    expect(updateRes.body.group.type).toBe('home');

    const detailBefore = await request(app)
      .get(`/api/groups/${groupId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(detailBefore.body.group.name).toBe('Goa Villa 4Stars');
    expect(detailBefore.body.group.type).toBe('home');

    const tempMember = detailBefore.body.members.find((m) => m.email === 'temp@test.com');
    const vedicMember = detailBefore.body.members.find((m) => m.email === 'vedic@test.com');

    // Removing a member with no expenses succeeds
    await request(app)
      .delete(`/api/groups/${groupId}/members/${tempMember.id}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    // Add an expense involving Vedic
    await request(app)
      .post(`/api/groups/${groupId}/expenses`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        description: 'Stay booking',
        amount: 2000,
        paidBy: ownerId,
        splitType: 'equal',
      })
      .expect(201);

    // Removing a member with existing expense activity is blocked cleanly
    await request(app)
      .delete(`/api/groups/${groupId}/members/${vedicMember.id}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(400);
  });

  it('allows editing and deleting split expenses from both Friends and Groups ledgers', async () => {
    const reg = await request(app).post('/api/auth/register').send({
      name: 'Krishna',
      email: 'k@test.com',
      password: 'password123',
      currency: 'INR',
    });
    const token = reg.body.token;
    const myId = reg.body.user.id;

    const fr = await request(app)
      .post('/api/friends')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Vedic', email: 'vedic2@test.com' })
      .expect(201);
    const friendId = fr.body.friend.id;

    // 1. Add 1-on-1 split (3500 equal => Vedic owes 1750, my personal share = 1750)
    const exp = await request(app)
      .post(`/api/friends/${friendId}/expenses`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        description: 'Dinner',
        amount: 3500,
        paidBy: myId,
        splitType: 'equal',
        trackPersonalShare: true,
      })
      .expect(201);

    let ledger = await request(app)
      .get(`/api/friends/${friendId}/ledger`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(ledger.body.friend.netAmount).toBe(1750);
    expect(ledger.body.expenses[0].trackedUserIds).toContain(myId);

    // 2. Edit 1-on-1 split amount to 2000 & exact split (1500 Vedic, 500 me)
    await request(app)
      .put(`/api/friends/${friendId}/expenses/${exp.body.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        description: 'Dinner updated',
        amount: 2000,
        paidBy: myId,
        splitType: 'exact',
        participants: [
          { userId: myId, value: 500 },
          { userId: friendId, value: 1500 },
        ],
        trackPersonalShare: true,
      })
      .expect(200);

    ledger = await request(app)
      .get(`/api/friends/${friendId}/ledger`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(ledger.body.friend.netAmount).toBe(1500);
    expect(ledger.body.expenses[0].description).toBe('Dinner updated');

    const nwAfterEdit = await request(app)
      .get('/api/networth')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(nwAfterEdit.body.totals.personalExpenses).toBe(500);

    // 3. Delete 1-on-1 split -> cascades linked personal transaction & resets balance to 0
    await request(app)
      .delete(`/api/friends/${friendId}/expenses/${exp.body.id}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    ledger = await request(app)
      .get(`/api/friends/${friendId}/ledger`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(ledger.body.friend.netAmount).toBe(0);
    expect(ledger.body.expenses).toHaveLength(0);

    const nwAfterDelete = await request(app)
      .get('/api/networth')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(nwAfterDelete.body.totals.personalExpenses).toBe(0);

    // 4. Edit a group split via PUT /api/groups/:id/expenses/:expenseId
    const grp = await request(app)
      .post('/api/groups')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Weekend', members: [{ name: 'Vedic', email: 'vedic2@test.com' }] })
      .expect(201);
    const groupId = grp.body.group.id;

    const grpExp = await request(app)
      .post(`/api/groups/${groupId}/expenses`)
      .set('Authorization', `Bearer ${token}`)
      .send({ description: 'Cab', amount: 1000, paidBy: myId, splitType: 'equal' })
      .expect(201);

    await request(app)
      .put(`/api/groups/${groupId}/expenses/${grpExp.body.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ description: 'Cab + Toll', amount: 1400, paidBy: myId, splitType: 'equal' })
      .expect(200);

    const grpDetail = await request(app)
      .get(`/api/groups/${groupId}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(grpDetail.body.expenses[0].description).toBe('Cab + Toll');
    expect(grpDetail.body.simplifiedDebts[0].amount).toBe(700);
  });
});
