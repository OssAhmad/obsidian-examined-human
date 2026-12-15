import assert from 'node:assert/strict';
import test from 'node:test';
import { TestElement } from '../../test-support/obsidian-dom.mjs';
import { createCommitmentPortfolioState, renderCommitmentPortfolio } from './portfolio-render.ts';
import { renderPortableCommitmentDetails } from './outcome-render.ts';

test('portable commitment dashboard filters, drills into history and preserves live manual control', async()=>{
  const root=new TestElement(), state=createCommitmentPortfolioState(), date='2026-12-10', prior='2026-12-09';
  const record={id:1,name:'Focus study',scopeIds:[7],scopeNames:['Mathematics'],scopes:[{id:7,recursive:true}],
    schedule:{kind:'daily'},lifecycle:'active',domains:['manual'],condition:{kind:'manual'},streakEligible:true,streak:{continuous:4,longest:6},
    outcomes:[
      {start:prior,end:prior,state:'passed',recorded:true,evidence:{predicates:[]}},
      {start:date,end:date,state:'open',recorded:false,evidence:null,progress:{draft:true,passed:true,evidence:[],manualDates:[date]}},
    ]};
  const opened=[], heatmap=[];
  let manual=0;
  renderCommitmentPortfolio(root,[record],state,{
    today:date,manual:()=>()=>{manual++;},
    renderDetails:(parent,current)=>renderPortableCommitmentDetails(parent,current,{
      today:date,openDay:d=>opened.push(d),historyLabel:o=>o.end===prior?'Under review':undefined,
      renderHeatmap:(_host,r)=>heatmap.push(r.id),
    }),
  });
  const control=label=>root.all().find(node=>node.getAttribute('aria-label')===label);
  assert.match(root.text(),/Draft/);
  const manualToggle=control('Remove manual confirmation');
  assert.equal(manualToggle.getAttribute('aria-pressed'),'true');
  manualToggle.click();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(manual,1);
  assert.deepEqual(heatmap,[]);
  const card=root.querySelector('.eh-portfolio-card');
  card.open=true;card.trigger('toggle');
  assert.deepEqual(heatmap,[1]);
  assert.match(root.text(),/Current streak: 4/);
  const history=card.children.find(node=>node.tag==='div'&&node.text().includes('Evidence')).children.find(node=>node.tag==='details');
  history.open=true;history.trigger('toggle');
  assert.match(root.text(),/Under review/);
  control('Open Daily Assessment for '+prior).click();
  assert.deepEqual(opened,[prior]);
  const search=control('Search commitments');
  search.value='physics';search.trigger('input');
  assert.match(root.text(),/No commitments/);
  search.value='mathematics';search.trigger('input');
  assert.match(root.text(),/Focus study/);
  assert(state.expanded.has(1));
  const domain=control('Evidence domain');
  domain.value='sql';domain.trigger('change');
  assert.match(root.text(),/No commitments/);
});
