'use client';

import {useMemo,useState} from 'react';
import {buildPostingCalendar} from '../lib/posting-calendar.mjs';
import './posting-calendar.css';

const zoneOptions=['America/New_York','America/Chicago','America/Denver','America/Los_Angeles','Asia/Manila','Asia/Singapore','UTC'];
const dayLabel=new Intl.DateTimeFormat(undefined,{weekday:'short',month:'short',day:'numeric',timeZone:'UTC'});

function CalendarProject({entry,onOpen,clock,showDate=false}) {
  const publishedAt=Number.isFinite(entry.instant)?new Date(entry.instant):null;
  return <div className="calendar-project" data-entry-state={entry.state}>
    <button type="button" className="calendar-project-title" onClick={()=>onOpen(entry.id,entry.screen)}>
      {entry.title}
    </button>
    <div className="calendar-project-state"><span>{entry.label}</span>
      {publishedAt&&['public','scheduled','refresh','scheduled-elsewhere'].includes(entry.state)&&
        <time dateTime={publishedAt.toISOString()}>{(showDate?clock.dateTime:clock.time).format(publishedAt)}</time>}
    </div>
  </div>;
}

function CalendarSlot({day,slot,options,clock,busy,onApply,onOpen}) {
  const {publication,planned}=slot;
  const status=publication?.state??(planned?'planned':'open');
  return <li className="calendar-slot" data-calendar-slot={slot.id} data-slot-status={status}>
    <div className="calendar-slot-heading"><strong>{slot.label}</strong>
      {!publication && !planned && <span>Open</span>}
      {!publication && planned && <span>Local plan</span>}
    </div>
    {publication&&<CalendarProject entry={publication} clock={clock} onOpen={onOpen}/>}
    {planned&&<div className="calendar-slot-plan">
      {publication&&<span>Local plan needs a new slot</span>}
      <CalendarProject entry={planned} clock={clock} onOpen={onOpen} showDate={planned.state==='scheduled-elsewhere'}/>
      <button className="text-button" type="button" disabled={busy} aria-label={'Clear local plan for '+slot.label+' on '+day.date}
        onClick={()=>void onApply({action:'clear',date:day.date,slot:slot.id})}>Clear plan</button>
    </div>}
    {!publication&&!planned&&options.length>0&&<select data-calendar-plan-choice value="" disabled={busy}
      aria-label={'Plan '+slot.label+' on '+day.date}
      onChange={event=>void onApply({action:'assign',date:day.date,slot:slot.id,projectId:event.target.value})}>
      <option value="" disabled>Plan a project</option>
      {options.map(entry=><option key={entry.id} value={entry.id}>{entry.title} · {entry.label}</option>)}
    </select>}
  </li>;
}

export default function PostingCalendar({calendar,projects,onOpen,onSave}) {
  const model=useMemo(()=>buildPostingCalendar(projects,calendar),[projects,calendar]);
  const [zoneDraft,setZoneDraft]=useState(null);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState(null);
  const clock=useMemo(()=>({
    time:new Intl.DateTimeFormat(undefined,{timeZone:model.timeZone,hour:'numeric',minute:'2-digit'}),
    dateTime:new Intl.DateTimeFormat(undefined,{timeZone:model.timeZone,month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}),
  }),[model.timeZone]);
  const unassigned=[...model.options.short,...model.options.long];

  async function apply(input) {
    setBusy(true);
    setMessage(null);
    try {
      await onSave(input);
      if(input.action==='time-zone') setZoneDraft(null);
      setMessage({error:false,content:input.action==='time-zone'?'Calendar time zone saved.':
        input.action==='clear'?'Local plan cleared.':'Local plan saved.'});
    } catch(error) {
      setMessage({error:true,content:error.message});
    } finally {
      setBusy(false);
    }
  }

  function saveZone(event) {
    event.preventDefault();
    void apply({action:'time-zone',timeZone:(zoneDraft??calendar?.timeZone??'').trim()||null});
  }

  return <section data-posting-calendar className="panel workflow-section posting-calendar" aria-labelledby="posting-calendar-heading">
    <header className="calendar-heading"><div><h2 id="posting-calendar-heading">Posting calendar</h2>
      <p>Two Shorts and one full video each day. A local plan is an assignment you can open for review.</p></div>
      <form className="calendar-zone" onSubmit={saveZone}>
        <label><span>Calendar time zone</span><input list="calendar-time-zones" placeholder={model.timeZone}
          value={zoneDraft??calendar?.timeZone??''} onChange={event=>setZoneDraft(event.target.value)} disabled={busy}/></label>
        <datalist id="calendar-time-zones">{zoneOptions.map(zone=><option key={zone} value={zone}/>)}</datalist>
        <button type="submit" className="subbutton" disabled={busy||zoneDraft===null}>Save zone</button>
      </form>
    </header>
    {message&&<p role={message.error?'alert':'status'} className={message.error?'job-error':'calendar-feedback'}>{message.content}</p>}
    <div className="calendar-days">
      {model.days.map(day=><section key={day.date} data-calendar-day={day.date} className="calendar-day" aria-label={dayLabel.format(new Date(day.date+'T12:00:00Z'))}>
        <header><h3><time dateTime={day.date}>{dayLabel.format(new Date(day.date+'T12:00:00Z'))}</time></h3>
          <span>{day.slots.filter(slot=>slot.publication).length}/3 confirmed</span></header>
        <ul className="calendar-slots">
          {day.slots.map(slot=><CalendarSlot key={slot.id} day={day} slot={slot} options={model.options[slot.format]}
            onApply={apply} onOpen={onOpen} clock={clock} busy={busy}/>)}
        </ul>
        {day.extra.length>0&&<div className="calendar-extra"><strong>Additional confirmed releases</strong>
          {day.extra.map(entry=><CalendarProject key={entry.videoId} entry={entry} clock={clock} onOpen={onOpen}/>)}</div>}
      </section>)}
    </div>
    {model.needsRefresh.length>0&&<aside className="calendar-unassigned" aria-label="Releases needing status refresh">
      <h3>Releases needing status refresh</h3>
      {model.needsRefresh.map(entry=><CalendarProject key={entry.videoId} entry={entry} clock={clock} onOpen={onOpen} showDate/>)}
    </aside>}
    {unassigned.length>0&&<details className="calendar-unassigned">
      <summary>Unassigned projects ({unassigned.length})</summary>
      {unassigned.map(entry=><CalendarProject key={entry.id} entry={entry} clock={clock} onOpen={onOpen}/>)}</details>}
  </section>;
}
