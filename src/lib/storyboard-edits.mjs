import {framesPerSecond} from './scene-timing.mjs';
import {broadcastSceneSpans,sceneChapter} from '../video/broadcast-scenes.mjs';
import {broadcastVisualShots,shotLabel} from '../video/subject-media.mjs';

const modes=new Set(['universal_studio','kids_story']);
export const maximumStoryboardText=500;
export const maximumStoryboardCaption=160;

const own=(value,key)=>Object.hasOwn(value,key);
const captionFor=item=>typeof item.editorCaption==='string'?item.editorCaption:null;

export function canEditStoryboard(project) {
  return Boolean(modes.has(project?.productionMode)&&project.status==='ready'&&project.assets&&
    !project.export&&!project.youtubeUpload?.receipt?.videoId&&project.youtubeUpload?.state!=='uploading'&&
    !['waiting','auditing','uploading'].includes(project.automaticUpload?.state));
}

function storyboardRevision(value) {
  let checksum=2166136261;
  const json=JSON.stringify(value);
  for(let index=0;index<json.length;index++) checksum=Math.imul(checksum^json.charCodeAt(index),16777619);
  return (checksum>>>0).toString(36);
}

function sourceChoice(shot) {
  return {key:shot.selectionKey,label:shot.asset?.label||shotLabel(shot),url:shot.asset?.url,
    video:shot.clip,start:shot.sourceStartSeconds,end:shot.sourceEndSeconds};
}

export function storyboardFor(project) {
  if(!canEditStoryboard(project)) return null;
  const {assets,productionMode:mode}=project;
  const kids=mode==='kids_story';
  const timeline=kids?assets.kidsTimeline:assets.generatedPlan;
  const raw=timeline?.scenes;
  const fps=kids?timeline?.format?.fps:framesPerSecond(project);
  if(!raw?.length||!Number.isInteger(fps)||fps<=0) return null;
  let scenes;
  let notice='';
  try {
    if(kids) {
      scenes=raw.map(scene=>({id:scene.id,heading:scene.heading??scene.action,
        durationFrames:scene.durationInFrames,lines:scene.lines.map(line=>({text:line.text,speaker:line.speaker,caption:captionFor(line)}))}));
    } else {
      const spans=broadcastSceneSpans(raw,assets.generatedAudio?.sceneTimings,Math.round(project.durationSeconds*fps));
      let shots;
      try {
        shots=broadcastVisualShots(project,assets,{requireFiles:true,includeChoices:true});
      } catch(error) {
        notice=error.message;
      }
      scenes=spans.map(({scene,start,end},index)=>({id:scene.sceneId,heading:scene.heading,
        durationFrames:end-start,narrationText:String(scene.narrationText??scene.narration??scene.caption??scene.heading??''),
        caption:captionFor(scene),allowOwned:!['diagram','ai_illustration'].includes(scene.visualMode),
        visual:shots&&{...sourceChoice(shots[index]),choices:shots[index].choices.map(sourceChoice)}}));
    }
  } catch {
    return null;
  }
  const ids=scenes.map(scene=>scene.id);
  if(ids.some(id=>typeof id!=='string'||!id.trim())||new Set(ids).size!==ids.length||
      scenes.some(scene=>!Number.isInteger(scene.durationFrames)||scene.durationFrames<1)) return null;
  const muted=!kids&&timeline.narration===false;
  const revision=storyboardRevision([project.id,mode,fps,muted,assets.mixUrl,scenes]);
  return {mode,fps,revision,scenes,muted,notice,maxSeconds:kids?180:project.format==='long'?2400:180};
}

function assertRecord(value,fields,description) {
  if(!value||Object.getPrototypeOf(value)!==Object.prototype||Object.keys(value).some(key=>!fields.includes(key))) {
    throw new Error(`Invalid ${description}. Refresh the storyboard and try again.`);
  }
}

function editedText(value,{caption=false,required=false}={}) {
  if(caption&&value===null) return null;
  const maximum=caption?maximumStoryboardCaption:maximumStoryboardText;
  if(typeof value!=='string'||value.length>maximum) {
    throw new Error(`Keep ${caption?'captions':'speech'} within ${maximum} characters.`);
  }
  const trimmed=value.trim().replace(/\s+/gu,' ');
  if(required&&!trimmed) throw new Error('A character dialogue line needs spoken words.');
  return trimmed;
}

function applyLines(scene,edits) {
  if(!Array.isArray(edits)) throw new Error('Choose dialogue lines from the prepared scene.');
  const seen=new Set();
  const lines=[...scene.lines];
  for(const edit of edits) {
    assertRecord(edit,['index','text','caption'],'dialogue edit');
    if(!Number.isInteger(edit.index)||!lines[edit.index]||seen.has(edit.index)) {
      throw new Error('Every dialogue edit must target one existing line.');
    }
    seen.add(edit.index);
    const {index}=edit;
    const line={...lines[index]};
    if(own(edit,'text')) line.text=editedText(edit.text,{required:true});
    if(own(edit,'caption')) line.caption=editedText(edit.caption,{caption:true});
    lines[index]=line;
  }
  return lines;
}

function appliedCaption(item,caption) {
  const {editorCaption:_previous,...rest}=item;
  return caption===null?rest:{...rest,editorCaption:caption};
}

function rewrittenPlan(plan,entries,model,cuts) {
  const originals=new Map(plan.scenes.map(scene=>[scene.sceneId,scene]));
  let previous;
  let elapsed=0;
  const chapters=[];
  const scenes=entries.map((row,index)=>{
    const earlier=originals.get(row.id);
    const scene=appliedCaption({...earlier,narrationText:row.narrationText},row.caption);
    if(!cuts) return scene;
    scene.durationSeconds=row.durationFrames/model.fps;
    scene.editorDurationFrames=row.durationFrames;
    const chapter=sceneChapter(scene);
    scene.chapterStart=Boolean(chapter)&&chapter!==previous;
    if(!index||chapter!==previous) chapters.push({chapterId:scene.chapterId,title:scene.chapterTitle,startSeconds:elapsed/model.fps,durationSeconds:0});
    elapsed+=row.durationFrames;
    chapters.at(-1).durationSeconds=elapsed/model.fps-chapters.at(-1).startSeconds;
    previous=chapter;
    return scene;
  });
  return {...plan,scenes,...(cuts?{editorTimed:true,chapters:chapters.filter(chapter=>chapter.title),
    ...(plan.pacing?{pacing:{...plan.pacing,hookSceneId:scenes[0].sceneId}}:{})}:{})};
}

function rewrittenStory(story,entries,model,cuts) {
  if(!story?.scenes?.length) throw new Error('The original Kids Story is unavailable. Reprepare this project.');
  const originals=new Map(story.scenes.map(scene=>[scene.id,scene]));
  const scenes=entries.map(row=>{
    const earlier=originals.get(row.id);
    if(!earlier||earlier.lines.length!==row.lines.length) throw new Error('The original dialogue has changed. Reprepare this project.');
    return {...earlier,...(cuts?{minSeconds:row.durationFrames/model.fps,editorDurationFrames:row.durationFrames}:{}),
      lines:earlier.lines.map((line,index)=>appliedCaption({...line,text:row.lines[index].text},row.lines[index].caption))};
  });
  return {...story,scenes};
}

export function applyStoryboardEdits(project,input) {
  const model=storyboardFor(project);
  if(!model) throw new Error('Only a prepared storyboard without an export or YouTube upload can be edited.');
  assertRecord(input,['revision','order','edits'],'storyboard save');
  if(input.revision!==model.revision) throw new Error('This storyboard changed. Reopen Review before saving.');
  const originals=new Map(model.scenes.map(scene=>[scene.id,scene]));
  const {order,edits}=input;
  if(!Array.isArray(order)||order.length!==originals.size||new Set(order).size!==originals.size||
      order.some(id=>!originals.has(id))||!Array.isArray(edits)||edits.length>originals.size) {
    throw new Error('Keep each existing scene exactly once in the storyboard.');
  }
  const kids=model.mode==='kids_story';
  const byId=new Map();
  const visualChanges=[];
  for(const edit of edits) {
    assertRecord(edit,kids?['id','durationFrames','lines']:['id','durationFrames','narrationText','caption','visual'],'scene edit');
    const earlier=originals.get(edit.id);
    if(!earlier||byId.has(edit.id)) throw new Error('Every edit must target one existing scene.');
    const row={...earlier};
    if(own(edit,'durationFrames')) {
      if(!Number.isInteger(edit.durationFrames)||edit.durationFrames<model.fps||edit.durationFrames>60*model.fps) {
        throw new Error('Set each changed scene to between 1 and 60 seconds.');
      }
      row.durationFrames=edit.durationFrames;
    }
    if(own(edit,'caption')) row.caption=editedText(edit.caption,{caption:true});
    if(own(edit,'narrationText')) {
      if(model.muted) throw new Error('This project was prepared without narration.');
      row.narrationText=editedText(edit.narrationText);
    }
    if(own(edit,'lines')) row.lines=applyLines(row,edit.lines);
    if(own(edit,'visual')) {
      assertRecord(edit.visual,['currentKey','replacementKey'],'visual selection');
      if(!earlier.visual||earlier.visual.key!==edit.visual.currentKey||
          !earlier.visual.choices.some(choice=>choice.key===edit.visual.replacementKey)) {
        throw new Error('Choose a current verified visual offered for this scene.');
      }
      visualChanges.push([edit.id,edit.visual.replacementKey]);
    }
    byId.set(edit.id,row);
  }
  const entries=order.map(id=>byId.get(id)??originals.get(id));
  const sceneDurations=entries.map(row=>row.durationFrames);
  const durationSeconds=sceneDurations.reduce((sum,frames)=>sum+frames,0)/model.fps;
  if(durationSeconds<4||durationSeconds>model.maxSeconds) {
    throw new Error(`Keep this storyboard between 4 and ${model.maxSeconds} seconds in total.`);
  }
  const timingChanged=entries.some((row,index)=>row.id!==model.scenes[index].id||row.durationFrames!==model.scenes[index].durationFrames);
  const speechChanged=entries.some(row=>{
    const earlier=originals.get(row.id);
    return kids?row.lines.some((line,index)=>line.text!==earlier.lines[index].text):row.narrationText!==earlier.narrationText;
  });
  const {mode}=model;
  const assets={...project.assets};
  const result={mode,assets,durationSeconds,sceneDurations,timingChanged,audioChanged:timingChanged||speechChanged,plan:null,story:null};
  if(kids) {
    result.story=rewrittenStory(project.kidsStory,entries,model,result.audioChanged);
    // Keep the ready timeline in sync for caption-only adjustments, which reuse the existing mix.
    if(!result.audioChanged) assets.kidsTimeline=rewrittenStory(assets.kidsTimeline,entries,model,false);
    return result;
  }
  const plan=rewrittenPlan(assets.generatedPlan,entries,model,result.audioChanged);
  result.plan=assets.generatedPlan=plan;
  assets.visualOverrides={...assets.visualOverrides,...Object.fromEntries(visualChanges)};
  if(timingChanged||speechChanged||visualChanges.length) {
    let endFrame=0;
    const sceneTimings=sceneDurations.map(frames=>{
      const startFrame=endFrame;
      endFrame+=frames;
      return {startFrame,endFrame};
    });
    broadcastVisualShots({...project,durationSeconds},{...assets,generatedAudio:{sceneTimings}},{requireFiles:true});
  }
  return result;
}
