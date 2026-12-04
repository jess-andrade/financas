import {test} from 'node:test';
import assert from 'node:assert/strict';
import {accentTone,contrastRatio,defaultAccent} from '../src/accent.ts';

test('acentos extremos mantêm contraste em superfícies claras, escuras e selecionadas',()=>{
  const channels=[0,64,128,191,255];
  for(const theme of ['light','dark']){
    for(const r of channels)for(const g of channels)for(const b of channels){
      const hex='#'+[r,g,b].map(v=>v.toString(16).padStart(2,'0')).join('');
      const {identity,foreground,ink,hover,backgrounds}=accentTone(hex,theme);
      for(const background of backgrounds)assert.ok(contrastRatio(foreground,background)>=4.5,hex+' '+theme);
      assert.ok(contrastRatio(identity,ink)>=4.5);
      assert.ok(contrastRatio(hover,ink)>=4.5);
    }
  }
  assert.deepEqual(accentTone('invalid','dark'),accentTone(defaultAccent,'dark'));
});
