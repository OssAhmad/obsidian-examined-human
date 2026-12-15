import test from 'node:test';
import assert from 'node:assert/strict';
import { TestElement } from '../../test-support/obsidian-dom.mjs';
import { renderNutritionDashboard } from './nutrition-render.ts';
import { renderFinancialDashboard } from './finance-render.ts';

const standardDocument = {
  createElement(tag) { return Object.assign(new TestElement(tag), { ownerDocument: this }); },
  createElementNS(namespace, tag) { assert.equal(namespace, 'http://www.w3.org/2000/svg'); return this.createElement(tag); },
};

test('portable Nutrition uses the same charts, foods, table, and date-specific capture hook', () => {
  const root = standardDocument.createElement('main');
  const dates = [];
  renderNutritionDashboard(root, {
    daily: [{date:'2026-03-03',calories:510,proteinG:25}],
    recordedDays:1, missingCaloriesDays:0, mealTypes:[],
    topFoods:[{food:'Rice',calories:130,timesLogged:1,proteinG:3}],
  },(_host,date)=>dates.push(date));
  assert.match(root.text(),/Average calories/);
  assert.match(root.text(),/Top foods by calories/);
  assert.match(root.text(),/Rice/);
  assert.deepEqual(dates,['2026-03-03']);
});

test('portable Finance preserves native mode, history gaps and exact edit selection', () => {
  const root = standardDocument.createElement('main');
  const edits = [];
  const val={label:'USD',asOfDate:'2026-03-03',referenceUnit:'USD',netWorth:75,assetTotal:75,
    liabilityTotal:0,valuedAccountCount:1,missingAccounts:[]};
  const account={accountId:7,accountName:'Cash',currency:'EUR'};
  const explorer={accountId:7,accountName:'Cash',nativeCurrency:'EUR',nativeBalance:50,nativeInflow:75,
    nativeOutflow:25,balanceHistory:[{date:'2026-03-01',nativeBalance:25},{date:'2026-03-02',nativeBalance:null},
      {date:'2026-03-03',nativeBalance:50}],engagements:[]};
  renderFinancialDashboard(root,{valuation:val,accounts:[account],explorer,endDate:'2026-03-03',
    recentTransactions:[{id:19,date:'2026-03-01',accountName:'Cash',engagementName:'Food',description:'Rice',
      kind:'normal',amount:-25,currency:'EUR'}]},{
      displayMode:'native',periodLabel:'Sample range', onEdit:(...args)=>edits.push(args),
  });
  assert.match(root.text(),/50 EUR/);
  assert.equal(root.all().filter(node=>node.tag==='polyline').length,2);
  root.all().find(node=>node.attributes['aria-label']==='Edit transaction 19').click();
  assert.deepEqual(edits,[['2026-03-01',19]]);
});
