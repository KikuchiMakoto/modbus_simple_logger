{let e=(e,t,n)=>e===0?null:t===e?{runId:e,cleanup:!1}:n?{runId:e,cleanup:!0}:null,t=new URL(`/modbus_simple_logger/pyodide/`,self.location.href).href,n=null,r=null,i=null,a=!1,o=0,s=!1,c=null,l=null,u=null,d=null,f=null,p=null,m=performance.now(),h=e=>{self.postMessage(e)},g=()=>e(o,c?Atomics.load(c,0):0,s),_=(e,t)=>!e||!Number.isInteger(t)||t<0||t>=e.length?0:e[t]??0,v=(e,t)=>{t!==``&&h({type:`output`,stream:e,text:t})},y=e=>{let t=e.split(`
`),n=[],r=!1;for(let e of t){if(/^\s{2}File "/.test(e)){if(r=e.includes(`/_pyodide/`)||e.includes(`, in _runner_run`))continue}else if(r){if(/^\s{3,}/.test(e))continue;r=!1}n.push(e)}return n.join(`
`)},b=e=>{let t=e.split(`
`).map(e=>e.trimEnd()).filter(e=>e!==``),n=t[t.length-1];return n===void 0||n===``?e:n},x=(e,t,n)=>{e&&(!Number.isInteger(t)||t<0||t>=e.length||(e[t]=n))},S=async(e,r,i,a,o)=>{h({type:`status`,message:`Initializing Pyodide...`}),l=new Float32Array(e),u=new Float32Array(r),d=new Float32Array(i),f=new Float32Array(a),p=new Uint8Array(o);let{loadPyodide:c}=await import(
/* @vite-ignore */
`${t}pyodide.mjs`);n=await c({indexURL:t}),n.setStdout({batched:e=>v(`stdout`,e)}),n.setStderr({batched:e=>v(`stderr`,e)}),n.globals.set(`_mark_stop_landed`,()=>{s=!0}),n.runPython(`
import asyncio
import signal
from pyodide.code import eval_code_async

class _ScriptRunner:
    task = None

async def _runner_run(code):
    _ScriptRunner.task = asyncio.ensure_future(eval_code_async(code, globals=globals()))
    try:
        await _ScriptRunner.task
    except SystemExit:
        # exit() / quit() / sys.exit() — Pyodide 314 ships the full stdlib so
        # these now exist and raise SystemExit. Treat them as a normal end of
        # the script rather than an error.
        pass
    finally:
        _ScriptRunner.task = None

def _runner_on_interrupt(signum, frame):
    # An interrupt can also be raised in the event loop's own code, between two
    # steps of the script. That one never reaches the script; the task.cancel()
    # that follows it does.
    try:
        in_script = _ScriptRunner.task is not None and asyncio.current_task() is _ScriptRunner.task
    except RuntimeError:
        in_script = False
    if in_script:
        _mark_stop_landed()
    raise KeyboardInterrupt

signal.signal(signal.SIGINT, _runner_on_interrupt)

def _runner_stop():
    task = _ScriptRunner.task
    if task is not None and not task.done():
        _mark_stop_landed()
        task.cancel()
        return True
    return False
`);let y=n,b=(e,t)=>{y.globals.set(e,t)};b(`GetAiRaw`,e=>_(l,Number(e))),b(`GetAiPhy`,e=>_(u,Number(e))),b(`GetAo`,e=>_(d,Number(e))),b(`SetAo`,(e,t)=>{let n=g();n&&h({type:`set_ao`,ch:Number(e),data:Number(t),...n})}),b(`SetAiTare`,e=>{let t=g();t&&h({type:`set_ai_tare`,ch:Number(e),...t})}),b(`GetParam`,e=>_(f,Number(e))),b(`SetParam`,(e,t)=>{x(f,Number(e),Number(t))}),b(`SetParamLabel`,(e,t)=>{let n=g();n&&h({type:`set_param_label`,ch:Number(e),text:String(t),...n})}),b(`Elapsed`,()=>(performance.now()-m)/1e3),n.setInterruptBuffer(p),h({type:`status`,message:`Ready`})};self.onmessage=async e=>{let t=e.data;if(t.type===`init`){i=t,c=new Int32Array(t.runSab),r||=S(t.rawSab,t.phySab,t.aoSab,t.paramSab,t.intSab);try{await r}catch(e){r=null,h({type:`error`,message:e.message})}}else if(t.type===`interrupt`){if(n&&a){p&&(p[0]=0);try{n.runPython(`_runner_stop()`)}catch{}}}else if(t.type===`run`){let{runId:e}=t,l=!1;if(!r){if(!i){h({type:`error`,runId:e,message:`Worker is not initialized`});return}r=S(i.rawSab,i.phySab,i.aoSab,i.paramSab,i.intSab)}if(a){h({type:`error`,runId:e,message:`Script is already running`});return}try{if(await r,!n)throw Error(`Pyodide is not available`);if(c&&Atomics.load(c,0)!==e)return;if(a){h({type:`error`,runId:e,message:`Script is already running`});return}if(l=!0,p&&p[0]===2){h({type:`interrupted`,runId:e,message:`Stopped`});return}a=!0,o=e,s=!1,m=performance.now(),h({type:`status`,message:`Running`}),n.globals.set(`__user_code__`,t.code),await n.runPythonAsync(`await _runner_run(__user_code__)`),h({type:`done`,runId:e,message:`Completed`})}catch(t){let i=t,a=i.message??String(i);n||(r=null),a.includes(`KeyboardInterrupt`)||a.includes(`CancelledError`)?h({type:`interrupted`,runId:e,message:`Stopped`}):a.includes(`SystemExit`)?h({type:`done`,runId:e,message:`Completed`}):h({type:`error`,runId:e,message:b(a),traceback:y(a)})}finally{l&&(a=!1,o=0,p&&(p[0]=0))}}}}