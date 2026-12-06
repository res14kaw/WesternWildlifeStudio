import test from 'node:test';
import assert from 'node:assert/strict';
import {buildPostingCalendar,updatePostingCalendar} from '../src/lib/posting-calendar.mjs';

const channelId='UC0ylLr49b5EY8PB3Zy5uybg';
const firstDay='2026-12-10';
const utc={now:Date.parse(firstDay+'T00:00:00Z'),systemZone:'UTC'};
const basic=(id,format='short',fields={})=>({id,format,status:'ready',subject:id,...fields});
const video=(project,id,overrides={})=>({...project,youtubeUpload:{state:'finished',receipt:{
  videoId:id,channelId,visibility:'scheduled',privacyStatus:'private',publishAt:firstDay+'T12:00:00Z',visibilityConfirmed:true,
  verifiedAt:'2026-12-09T11:00:00Z',...overrides,
}}});
const slotPlan=(slot,projectId,date=firstDay)=>({slot,projectId,date});

test('a seven-day view respects the configured IANA time zone across a daylight-saving boundary',()=>{
  const state=updatePostingCalendar({}, {action:'time-zone',timeZone:'America/New_York'}, [],utc);
  const result=buildPostingCalendar([],state,{now:Date.parse('2026-11-01T00:30:00Z'),systemZone:'UTC'});
  assert.equal(result.timeZone,'America/New_York');
  assert.deepEqual(result.days.map(day=>day.date),['2026-10-31','2026-11-01','2026-11-02','2026-11-03','2026-11-04','2026-11-05','2026-11-06']);
  assert.ok(result.days.every(day=>day.slots.length===3&&day.slots.every(slot=>!slot.publication&&!slot.planned)));
  assert.throws(()=>updatePostingCalendar({}, {action:'time-zone',timeZone:'+11:00'}, [],utc),/valid time zone/);
  assert.equal(updatePostingCalendar(state, {action:'time-zone',timeZone:null}, [],utc).timeZone,null);
});

test('local plans round-trip, match format, and never become confirmed platform releases',()=>{
  const candidates=[basic('short'),basic('doc','long')];
  const assign={action:'assign',...slotPlan('short-1','short')};
  const saved=updatePostingCalendar({},assign,candidates,utc);
  assert.deepEqual(saved.plans,[slotPlan('short-1','short')]);
  const result=buildPostingCalendar(candidates,JSON.parse(JSON.stringify(saved)),utc);
  assert.equal(result.days[0].slots[0].planned.id,'short');
  assert.equal(result.days[0].slots[0].publication,null);
  assert.deepEqual(result.options.short,[]);
  assert.throws(()=>updatePostingCalendar(saved,{...assign,slot:'long'},candidates,utc),/fits this release slot/);
  assert.throws(()=>updatePostingCalendar(saved,{...assign,slot:'short-2'},candidates,utc),/already assigned/);
  assert.throws(()=>updatePostingCalendar(saved,{...assign,date:'2026-02-30'},candidates,utc),/valid calendar date/);
  assert.deepEqual(updatePostingCalendar(saved,{...assign,action:'clear'},candidates,utc).plans,[]);
});

test('a past, unpublished plan can be reassigned to a current slot',()=>{
  const candidates=[basic('short')];
  const prior={plans:[slotPlan('short-2','short','2026-12-09')]};
  assert.equal(buildPostingCalendar(candidates,prior,utc).options.short.length,1);
  assert.deepEqual(updatePostingCalendar(prior,{action:'assign',...slotPlan('short-1','short')},candidates,utc).plans,[slotPlan('short-1','short')]);
});

test('only current, authentic platform receipts count and an exact video ID cannot count twice',()=>{
  const common=video(basic('earlier'),'ABCDEFGHIJK');
  const fresher=video(basic('more recent'),'ABCDEFGHIJK',{publishAt:firstDay+'T14:00:00Z',verifiedAt:'2026-12-09T21:00:00Z'});
  const wrongChannel=video(basic('other channel','long'),'0123456789-', {channelId:'UCbad'});
  const privateOrPending=video(basic('processing','long'),'aaaaaaaaa-1',{pendingProcessing:true});
  const computerOnly=video(basic('not confirmed','long'),'aaaaaaaaa-2',{visibilityConfirmed:false});
  const badId=video(basic('not a real receipt','long'),'0');
  const result=buildPostingCalendar([common,fresher,wrongChannel,privateOrPending,computerOnly,badId],{},utc);
  assert.deepEqual(result.days[0].slots.map(slot=>slot.publication?.id),['more recent',undefined,undefined]);
  assert.equal(result.days[0].extra.length,0);
  assert.ok(result.options.long.some(item=>item.id==='processing'&&item.state==='processing'));
  assert.ok(result.options.long.some(item=>item.id==='not confirmed'&&item.state==='held'));
  assert.throws(()=>updatePostingCalendar({}, {action:'assign',...slotPlan('short-1','earlier')}, [common,fresher],utc),/already has a YouTube release/);
});

test('a newer Private receipt invalidates an old scheduled copy and due releases need refresh',()=>{
  const old=video(basic('old'),'ABCDEFGHIJK');
  const fresh=video(basic('fresh'),'ABCDEFGHIJK',{visibility:'private',publishAt:null,verifiedAt:'2026-12-09T23:00:00Z'});
  const late=video(basic('needs refresh'),'8765432109Z',{publishAt:'2026-12-09T22:00:00Z'});
  const result=buildPostingCalendar([old,fresh,late],{},utc);
  assert.ok(result.days.every(day=>day.slots.every(slot=>!slot.publication)));
  assert.deepEqual(result.needsRefresh.map(item=>item.id),['needs refresh']);
  assert.equal(result.options.short.filter(item=>item.videoId==='ABCDEFGHIJK').length,1);
});

test('matching platform releases take the intended slot before unrelated confirms are allocated',()=>{
  const early=video(basic('outside assignment'),'ABCDEFGHIJK',{publishAt:firstDay+'T01:00:00Z'});
  const later=video(basic('checked'),'BBBBBBBBBB1',{publishAt:firstDay+'T02:00:00Z'});
  const blocked=basic('backup');
  const plans={plans:[slotPlan('short-1','checked'),slotPlan('short-2','backup')]};
  const result=buildPostingCalendar([early,later,blocked],plans,utc);
  assert.deepEqual(result.days[0].slots.map(slot=>slot.publication?.id),['checked','outside assignment',undefined]);
  assert.equal(result.days[0].slots[0].planned,null);
  assert.equal(result.days[0].slots[1].planned.id,'backup');
});

test('a confirmed Public receipt is assigned to a day only when the actual publication time is available',()=>{
  const publicStatus={visibility:'public',privacyStatus:'public',publishAt:null};
  const dated=video(basic('dated'),'DABCDEFGHIJ',{...publicStatus,publishedAt:firstDay+'T01:00:00Z'});
  const unknown=video(basic('unknown'),'UABCDEFGHIJ',publicStatus);
  const result=buildPostingCalendar([dated,unknown],{timeZone:'UTC'},{...utc,now:utc.now+7200*1000});
  assert.deepEqual(result.days[0].slots.map(slot=>slot.publication?.id),['dated',undefined,undefined]);
  assert.deepEqual(result.options.short,[]);
});
