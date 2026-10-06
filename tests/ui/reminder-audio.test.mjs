import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const source=readFileSync(new URL('../../dist/js/reminder-audio.js',import.meta.url),'utf8');
function audioFixture({suspended=false,blocked=false,supported=true}={}){
  const timers=new Map(),oscillators=[],envelopes=[],states=[];
  let context,sequence=0;
  class Audio {
    constructor(){context=this;this.state=suspended?'suspended':'running';this.currentTime=20;this.destination={};}
    addEventListener(){}
    resume(){if(blocked)return Promise.reject(new Error('gesture required'));this.state='running';return Promise.resolve();}
    close(){this.state='closed';return Promise.resolve();}
    createOscillator(){const node={frequency:{},start(at){this.startAt=at;},stop(at){this.stopAt=at;this.stops=(this.stops||0)+1;},connect(){},disconnect(){this.disconnected=true;}};oscillators.push(node);return node;}
    createGain(){const events=[];const node={gain:{setValueAtTime(value,at){events.push([value,at]);},exponentialRampToValueAtTime(value,at){events.push([value,at]);}},connect(){},disconnect(){this.disconnected=true;}};envelopes.push(events);return node;}
  }
  const window=supported?{AudioContext:Audio}:{};
  runInNewContext(source,{window,setTimeout(fn,delay){const id=++sequence;timers.set(id,{fn,delay});return id;},clearTimeout(id){timers.delete(id);}});
  const audio=window.createZooReminderAudio({onState:state=>states.push(state)});
  return {audio,timers,oscillators,envelopes,states,get context(){return context;}};
}
test('quiet bell repeats only for active reminders; redraw does not duplicate loops',()=>{
  const f=audioFixture();f.audio.unlock();
  assert.equal(f.oscillators.length,0,'gesture arms audio without making noise');
  f.audio.update(true);f.audio.update(true);
  assert.equal(f.audio.state,'playing');assert.equal(f.oscillators.length,6);assert.equal(f.timers.size,1);
  const [id,timer]=[...f.timers][0];assert.equal(timer.delay,6500);
  f.timers.delete(id);timer.fn();assert.equal(f.oscillators.length,12);assert.equal(f.timers.size,1);
});
test('acknowledgment immediately stops scheduled notes and clears repetition',()=>{
  const f=audioFixture();f.audio.update(true);f.audio.update(false);
  assert.equal(f.audio.state,'idle');assert.equal(f.timers.size,0);
  assert.ok(f.oscillators.every(node=>node.disconnected&&node.stops===2));
  f.audio.update(true);assert.equal(f.oscillators.length,12,'a new request can alert again');
});
test('bell has gentle envelopes and harmonic notes rather than a sharp constant alarm',()=>{
  const f=audioFixture();f.audio.update(true);
  assert.deepEqual(f.oscillators.map(node=>node.frequency.value),[523.25,1046.5,659.25,1318.5,783.99,1567.98]);
  assert.ok(f.envelopes.every(events=>events[0][0]===.0001&&events.at(-1)[0]===.0001));
  assert.ok(f.envelopes.every(events=>events[1][0]<=.055&&events[1][1]>events[0][1]));
});
test('autoplay denial exposes blocked state and a later gesture resumes reminders',async()=>{
  const f=audioFixture({suspended:true,blocked:true});f.audio.update(true);await Promise.resolve();await Promise.resolve();
  assert.equal(f.audio.state,'blocked');assert.equal(f.timers.size,0);assert.equal(f.oscillators.length,0);
  f.context.state='running';f.audio.unlock();assert.equal(f.audio.state,'playing');assert.equal(f.oscillators.length,6);
});
test('missing audio support does not fail or create a looping timer',()=>{
  const f=audioFixture({supported:false});f.audio.update(true);assert.equal(f.audio.state,'unavailable');assert.equal(f.timers.size,0);
  f.audio.update(false);assert.equal(f.audio.state,'idle');
});
test('destroy prevents a pending resume from starting sound',async()=>{
  const f=audioFixture({suspended:true});f.audio.update(true);f.audio.destroy();await Promise.resolve();
  assert.equal(f.audio.state,'idle');assert.equal(f.timers.size,0);assert.equal(f.context.state,'closed');
});
