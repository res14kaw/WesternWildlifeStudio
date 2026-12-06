import {spawn} from 'node:child_process';
import {existsSync} from 'node:fs';
import path from 'node:path';
import {programFile} from './studio-runtime.mjs';

export function runPythonYoutubeUpload(spec, onProgress) {
  const script=programFile('scripts','youtube_upload.py');
  const venv=path.resolve('.venv',process.platform==='win32'?'Scripts/python.exe':'bin/python');
  const fallback=process.platform==='win32'?'python':'python3';
  const python=process.env.WWS_UPLOAD_PYTHON || (existsSync(venv)?venv:process.env.WWS_PYTHON || fallback);
  return new Promise((resolve,reject)=>{
    const helper=spawn(python,[script],{windowsHide:true,stdio:['pipe','pipe','ignore']});
    let pending='',receipt,failure;
    const stopped=()=>Object.assign(new Error('The Python transfer stopped. Check or retry the same saved Private upload.'),{code:'python_upload_failed'});
    const timeout=setTimeout(()=>{failure=stopped();helper.kill();},25*60_000);
    helper.stdout.setEncoding('utf8');
    helper.stdout.on('data',chunk=>{
      pending+=chunk;
      if(pending.length>64*1024){failure=stopped();helper.kill();return;}
      const lines=pending.split('\n');
      pending=lines.pop();
      for(const line of lines){
        if(!line.trim()) continue;
        let message;
        try{message=JSON.parse(line);}
        catch{failure=stopped();helper.kill();return;}
        if(message?.kind==='error'){
          failure=Object.assign(new Error(message.message),{code:message.code});
        }else if(message?.kind==='result'){
          receipt=message.receipt;
        }else if(message?.kind==='progress'&&Number.isSafeInteger(message.bytesSent)&&message.totalBytes===spec.size){
          try{onProgress?.({phase:'uploading',bytesSent:message.bytesSent,totalBytes:message.totalBytes});}
          catch{failure=stopped();helper.kill();return;}
        }
      }
    });
    helper.once('error',()=>{clearTimeout(timeout);reject(stopped());});
    helper.once('close',code=>{
      clearTimeout(timeout);
      if(code!==0 || failure || !receipt) reject(failure || stopped());
      else resolve(receipt);
    });
    helper.stdin.on('error',()=>{});
    // The current access credential and session only pass through the child's stdin.
    helper.stdin.end(JSON.stringify(spec));
  });
}
