import test from 'node:test';
import assert from 'node:assert/strict';
import {createOwnerTelegramMemory, extractOwnerPreferences} from '../server/services/ownerTelegramMemory.js';

const env={GENIFFY_ASSISTANT_MEMORY_ENABLED:'1',GENIFFY_ASSISTANT_SCOPE_KEY:'fixture-scope-key-not-a-real-secret-0000'};
function fake(){
  const spaces=new Map(); const erased=[];
  return {spaces,erased,client:{
    space(name){
      if(!spaces.has(name)) spaces.set(name,new Map());
      const data=spaces.get(name);
      return {memories:{add:async event=>{data.set(event.externalId,{...event,status:'learned'});return {status:'learned'};}},
        sources:{get:async ({externalId})=>data.get(externalId)}};
    },
    forgetSpace:async name=>{erased.push(name); spaces.get(name).clear();},
  }};
}
test('owner memory is opt in and only stores typed preferences under an opaque owner scope',async()=>{
  const {spaces,erased,client}=fake();
  assert.equal(createOwnerTelegramMemory({ownerId:'123',env:{...env,GENIFFY_ASSISTANT_MEMORY_ENABLED:'0'},client}),null);
  const one=createOwnerTelegramMemory({ownerId:'123',env,client});
  const two=createOwnerTelegramMemory({ownerId:'456',env,client});
  assert.equal(await one.save('name','Real person'),false);
  assert.equal(await one.save('language','hinglish'),true);
  assert.equal(await two.save('tone','formal'),true);
  assert.deepEqual(await one.recall(),{language:'hinglish'});
  assert.deepEqual(await two.recall(),{tone:'formal'});
  assert.ok([...spaces.keys()].every(s=>/^khatabook-owner-[a-f0-9]{32}$/.test(s)));
  assert.equal(await one.forget(),true);
  assert.equal(erased.length,1);
  assert.deepEqual(await one.recall(),{});
  assert.deepEqual(await two.recall(),{tone:'formal'});
});

test('natural preference capture accepts only explicit language instructions', () => {
  assert.deepEqual(extractOwnerPreferences('Hinglish me baat karo'), { language: 'hinglish' });
  assert.deepEqual(extractOwnerPreferences('Please reply in English'), { language: 'english' });
  assert.deepEqual(extractOwnerPreferences('English me baat mat karo'), {});
  assert.deepEqual(extractOwnerPreferences('Customer Rohan English me baat karo'), {});
});
