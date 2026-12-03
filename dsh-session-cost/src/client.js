window.__ModuleLoader__.load({
  id:'@local/session-cost',
  factory(require) {
    const React=require('react'), h=React.createElement;
    let portal; try {portal=require('react-dom').createPortal;} catch {}
    /*__CORE__*/
    /*__CSS__*/

    const NS='session-cost', DASH='\u2014';
    let popoverSeq=0;

    //#region formatting
    const pad=n=>String(n).padStart(2,'0');
    const count=n=>Number.isFinite(n)?n.toLocaleString('zh-CN'):DASH;
    const amount=n=>{
      if(!Number.isFinite(n))return DASH;
      if(n>0&&n<1)return n.toFixed(4);
      return n.toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2});
    };
    const money=n=>Number.isFinite(n)?'\u00a5'+amount(n):DASH;
    const knownCost=s=>pricingStatus(s)==='unknown'?null:s.cost;
    function costLabel(summary,value=summary.cost) {
      const status=pricingStatus(summary);
      if(status==='unknown')return '待核对';
      return status==='partial'?`已计价 ${money(value)}`:money(value);
    }
    const compact=n=>Number.isFinite(n)?new Intl.NumberFormat('en',{notation:'compact',maximumFractionDigits:1}).format(n):DASH;
    const pct=n=>Number.isFinite(n)?(n*100).toFixed(1)+'%':DASH;
    const cacheHit=summary=>summary&&summary.input+summary.cacheRead+summary.cacheWrite>0?pct(summary.cacheRate):DASH;
    const balanceMoney=(n,currency)=>currency==='CNY'?money(n):new Intl.NumberFormat('zh-CN',{style:'currency',currency,maximumFractionDigits:4}).format(n);
    // Accounting is anchored to Beijing time; display follows the same clock so
    // the numbers match the day/peak boundaries no matter where the app runs.
    const beijing=time=>new Date(time+8*3600000);
    const clock=time=>time?pad(beijing(time).getUTCHours())+':'+pad(beijing(time).getUTCMinutes()):DASH;
    const daysInMonth=key=>new Date(Date.UTC(Number(key.slice(0,4)),Number(key.slice(5,7)),0)).getUTCDate();
    //#endregion

    //#region icons
    const Svg=({size=14,children,...rest})=>h('svg',{viewBox:'0 0 24 24',width:size,height:size,fill:'none','aria-hidden':true,stroke:'currentColor',strokeWidth:1.5,strokeLinecap:'round',strokeLinejoin:'round',...rest},children);
    const IconCost=props=>h(Svg,props,h('rect',{x:2.7,y:6.2,width:18.6,height:13.3,rx:3}),h('path',{d:'M2.7 10.5h18.6'}),h('circle',{cx:17.1,cy:14.6,r:1.25,fill:'currentColor',stroke:'none'}));
    const IconRefresh=props=>h(Svg,props,h('path',{d:'M20 11.2a8 8 0 1 0-.35 3.3'}),h('path',{d:'M20 4.6v6.6h-6.6'}));
    const IconDownload=props=>h(Svg,props,h('path',{d:'M12 4v10.4'}),h('path',{d:'M7.9 10.5 12 14.6l4.1-4.1'}),h('path',{d:'M4.8 19.2h14.4'}));
    const IconChevron=props=>h(Svg,props,h('path',{d:'m9.2 5.6 6.2 6.4-6.2 6.4'}));
    const IconEmpty=props=>h(Svg,{size:20,...props},h('path',{d:'M4 19V9.5M9.3 19V5M14.7 19v-6.5M20 19V8'}),h('path',{d:'M3 19h18'}));
    //#endregion

    //#region ledger
    function createLedger(remote,fetchIndex) {
      let state={records:[],failures:[],sessions:0,updatedAt:0,rates:{},status:'idle',progress:null,error:undefined};
      let active, busy=false, controller, timer, soon, trailing=false, disposed=false;
      let lastStarted=0;
      const listeners=new Set(), cache=new Map(), summaries=new Map();
      const publish=(patch,resetSummaries=true)=>{
        state={...state,...patch};
        if(resetSummaries)summaries.clear();
        for(const fn of listeners)fn();
      };
      const refresh=(options={})=>{
        if(disposed)return;
        if(active)return active;
        if(soon){clearTimeout(soon);soon=undefined;}
        trailing=false;
        controller=new AbortController();
        busy=true;
        lastStarted=Date.now();
        // Status-only update: records and rates are unchanged, so keep the
        // folded summaries and let the panel render at once.
        publish({status:'loading',error:undefined,progress:null},false);
        let reportedAt=0;
        // A large ledger reports once per session; keep the progress text live
        // without re-rendering the whole dashboard on every completed read.
        const report=(done,total)=>{
          const now=Date.now();
          if(done<total&&now-reportedAt<150)return;
          reportedAt=now;
          publish({progress:{done,total}},false);
        };
        const {signal}=controller;
        const forceVerify=options.forceVerify===true;
        const readSessions=()=>loadLedger(remote,{cache,signal,progress:report,forceVerify});
        active=readLedgerSnapshot(fetchIndex,readSessions,{signal,forceVerify})
          .then(result=>{
            if(disposed)return;
            const same=result.records.length===state.records.length&&result.records.every((row,index)=>row===state.records[index]);
            publish({...result,records:same?state.records:result.records,status:'ready',progress:null},!same);
          })
          .catch(error=>{
            if(signal.aborted||disposed)return;
            // A connection may lose access between refreshes. Discard its last
            // totals until a new authorized snapshot has been delivered.
            cache.clear();
            publish({status:'error',error:error.message,progress:null,records:[],failures:[],sessions:0,updatedAt:0,stats:null});
          })
          .finally(()=>{
            busy=false;active=undefined;
            // Tokens that arrived during the scan are not in its snapshot; run
            // one quiet trailing scan instead of waiting for the minute timer.
            if(trailing){trailing=false;if(listeners.size>0)refreshSoon(2000);}
          });
        return active;
      };
      // Streaming tokens arrive far faster than a full ledger read; coalesce
      // them into one trailing refresh instead of starting a scan per chunk.
      const refreshSoon=(delay=1500)=>{
        if(disposed||document.visibilityState==='hidden')return;
        if(busy){trailing=true;return;}
        if(soon)return;
        // A streaming turn may update its token projection many times a second.
        const wait=Math.max(delay,15000-(Date.now()-lastStarted));
        soon=setTimeout(()=>{soon=undefined;if(listeners.size&&document.visibilityState!=='hidden')void refresh();},wait);
      };
      const tick=()=>{if(document.visibilityState!=='hidden'&&Date.now()-state.updatedAt>=60000)void refresh();};
      const onVisible=()=>{if(document.visibilityState==='visible'&&Date.now()-state.updatedAt>=15000)void refresh();};
      return {
        setRates:rates=>publish({rates}),
        // One folded summary per filter, reused across the hero, chart, table and
        // dock until the ledger or the rates actually change.
        summary:options=>{
          const key=JSON.stringify(options??{});
          let result=summaries.get(key);
          if(!result){result=summarize(state.records,options,state.rates);summaries.set(key,result);}
          return result;
        },
        subscribe(fn){
          listeners.add(fn);
          if(listeners.size===1){timer=setInterval(tick,60000);document.addEventListener('visibilitychange',onVisible);}
          return ()=>{
            listeners.delete(fn);
            if(listeners.size===0){clearInterval(timer);timer=undefined;document.removeEventListener('visibilitychange',onVisible);}
          };
        },
        getSnapshot:()=>state,
        refresh,refreshSoon,
        dispose(){
          disposed=true;
          controller?.abort();
          trailing=false;
          if(soon)clearTimeout(soon);
          if(timer){clearInterval(timer);timer=undefined;}
          document.removeEventListener('visibilitychange',onVisible);
          listeners.clear();cache.clear();summaries.clear();
        },
      };
    }
    function useLedger(ledger,maxAge=60000) {
      const state=React.useSyncExternalStore(ledger.subscribe,ledger.getSnapshot,ledger.getSnapshot);
      // Reopening a recently visited page shares its accepted ledger snapshot.
      React.useEffect(()=>{
        const updatedAt=ledger.getSnapshot().updatedAt;
        if(!updatedAt||Date.now()-updatedAt>maxAge)void ledger.refresh();
      },[ledger,maxAge]);
      return state;
    }
    //#endregion

    //#region balance
    function useBalance(readAccountBalance) {
      const [state,setState]=React.useState({status:'loading'});
      const generation=React.useRef(0);
      const load=React.useCallback(()=>{
        const request=++generation.current;
        setState(current=>current.status==='ready'?{...current,stale:false}:{status:'loading'});
        Promise.resolve().then(()=>readAccountBalance())
          .then(body=>{if(request===generation.current)setState({status:'ready',body});})
          .catch(()=>{if(request===generation.current)setState(current=>current.status==='ready'?{...current,stale:true}:{status:'error'});});
      },[readAccountBalance]);
      React.useEffect(()=>{
        void load();
        const timer=setInterval(()=>{if(document.visibilityState!=='hidden')void load();},120000);
        return ()=>{clearInterval(timer);generation.current++;};
      },[load]);
      return [state,load];
    }
    function readBalance(state) {
      const body=state?.status==='ready'?state.body:undefined;
      if(!body||body.ok!==true||!Array.isArray(body.infos)||body.infos.length===0)return undefined;
      const info=body.infos.find(entry=>entry.currency==='CNY')??body.infos[0];
      const total=Number(info.totalBalance), granted=Number(info.grantedBalance), topped=Number(info.toppedUpBalance);
      if(!Number.isFinite(total))return undefined;
      return {currency:info.currency??'CNY',total,granted:Number.isFinite(granted)?granted:0,topped:Number.isFinite(topped)?topped:0};
    }
    //#endregion

    //#region primitives
    function IconButton({label,onClick,disabled,className='',children}) {
      return h('button',{type:'button',className:`dsc-icon-btn ${className}`.trim(),title:label,'aria-label':label,onClick,disabled},children);
    }

    function Trend({kind,points,truncated}) {
      const peak=points.reduce((best,point)=>point.cost>best.cost?point:best,{cost:0});
      const max=Math.max(peak.cost,.000001);
      const axisEvery=kind==='hour'?6:Math.max(1,Math.ceil(points.length/6));
      const caption=peak.cost>0
        ? `${truncated?'最近 60 天 / ':''}峰值 ${kind==='hour'?`${pad(peak.slot)}:00`:shortDay(peak.key)}　${peak.label}`
        : '暂无已计价消费';
      return h('div',{className:'dsc-trend'},
        h('div',{className:'dsc-trend-head'},
          h('h2',null,kind==='hour'?'\u5206\u65f6\u6d88\u8d39':'\u6bcf\u65e5\u6d88\u8d39'),
          h('p',null,caption)),
        h('div',{className:'dsc-chart',role:'img','aria-label':kind==='hour'?'\u5206\u65f6\u6d88\u8d39\u56fe':'\u6bcf\u65e5\u6d88\u8d39\u56fe'},points.map(point=>
          h('div',{className:'dsc-col'+(point.now?' is-now':''),key:point.key,title:`${point.title} · ${point.label} · ${count(point.tokens)} tokens · ${count(point.calls)} 次`},
            h('i',{style:{height:`${point.cost?Math.max(2,point.cost/max*100):0}%`}})))),
        h('div',{className:'dsc-axis','aria-hidden':'true'},points.map((point,index)=>
          h('span',{key:point.key},index%axisEvery===0?point.axis:'\u00a0'))),
        h('details',{className:'dsc-table-details'},
          h('summary',null,kind==='hour'?'\u9010\u65f6\u660e\u7ec6':'\u9010\u65e5\u660e\u7ec6'),
          h('div',{className:'dsc-table-wrap'},h('table',{className:'dsc-table'},
            h('thead',null,h('tr',null,['\u65f6\u6bb5','\u6d88\u8d39','Tokens','\u8c03\u7528'].map(key=>h('th',{key},key)))),
            h('tbody',null,points.map(point=>h('tr',{key:point.key},
              h('td',null,kind==='hour'?`${pad(point.slot)}:00`:point.key),
               h('td',null,point.label),
              h('td',null,count(point.tokens)),
              h('td',null,count(point.calls)))))))));
    }

    // A small anchored surface, never a full-screen modal. It portals to the
    // body because the docked composer clips fixed descendants.
    function Popover({id,anchorRef,label,onClose,children,useDocumentPortal,useDocumentViewport}) {
      const Portal=useDocumentPortal?.();
      const viewport=useDocumentViewport?.();
      const page=anchorRef.current?.ownerDocument ?? document;
      const view=page.defaultView ?? window;
      const panel=React.useRef(null);
      const focused=React.useRef(false);
      const skipRestore=React.useRef(false);
      const close=React.useRef(onClose);
      close.current=onClose;
      const [position,setPosition]=React.useState(null);
      React.useLayoutEffect(()=>{
        const place=()=>{
          const rect=anchorRef.current?.getBoundingClientRect();
          if(!rect)return;
          const viewportWidth=viewport?.width ?? view.innerWidth;
          const viewportHeight=viewport?.height ?? view.innerHeight;
          const width=Math.min(340,viewportWidth-24);
          const left=Math.max(12,Math.min(rect.left,viewportWidth-width-12));
          const above=rect.top-12;
          const next=above>=220
            ?{left,width,bottom:viewportHeight-rect.top+8,maxHeight:Math.max(200,above-8)}
            :{left,width,top:rect.bottom+8,maxHeight:Math.max(200,viewportHeight-rect.bottom-20)};
          setPosition(current=>current&&['left','width','bottom','top','maxHeight'].every(key=>current[key]===next[key])?current:next);
        };
        place();
        view.addEventListener('resize',place);
        view.addEventListener('scroll',place,true);
        const observer=view.ResizeObserver?new view.ResizeObserver(place):null;
        if(observer&&anchorRef.current)observer.observe(anchorRef.current);
        return ()=>{
          view.removeEventListener('resize',place);
          view.removeEventListener('scroll',place,true);
          observer?.disconnect();
        };
      },[anchorRef,view,viewport]);
      React.useEffect(()=>{
        const previous=page.activeElement;
        const onDown=event=>{
          if(panel.current?.contains(event.target))return;
          if(anchorRef.current?.contains(event.target))return;
          skipRestore.current=true;
          close.current();
        };
        const onKey=event=>{if(event.key==='Escape'){event.preventDefault();close.current();}};
        page.addEventListener('pointerdown',onDown,true);
        page.addEventListener('keydown',onKey);
        return ()=>{
          page.removeEventListener('pointerdown',onDown,true);
          page.removeEventListener('keydown',onKey);
          if(!skipRestore.current)previous?.focus?.();
        };
      },[anchorRef,page]);
      React.useEffect(()=>{
        if(position&&!focused.current){focused.current=true;panel.current?.focus();}
      },[position]);
      if(!position)return null;
      const body=h('div',{className:'dsc-pop',id,role:'dialog','aria-label':label,tabIndex:-1,ref:panel,
        onBlur:event=>{
          if(event.currentTarget.contains(event.relatedTarget))return;
          if(event.relatedTarget&&anchorRef.current?.contains(event.relatedTarget))return;
          skipRestore.current=true;
          close.current();
        },
        style:{left:position.left,width:position.width,maxHeight:position.maxHeight,...(position.bottom!==undefined?{bottom:position.bottom}:{top:position.top})}},children);
      if(Portal)return h(Portal,null,body);
      return portal?portal(body,page.body):body;
    }
    //#endregion

    //#region dashboard

    function ModelRow({model,total}) {
      const name=(model.model??'').toLowerCase();
      const tag=/pro/.test(name)?'PRO':/flash/.test(name)?'FLASH':'MODEL';
      const share=total>0?model.cost/total:0;
      const pending=(model.unpriced??0)+(model.invalid??0);
      const cost=costLabel(model);
      const tps=Number.isFinite(model.tps)&&model.tps>0?`${model.tps.toFixed(1)} TPS`:'TPS \u2014';
      return h('details',{className:'dsc-model'},
        h('summary',{className:'dsc-model-row'},
          h('span',{className:'dsc-model-tag'},tag),
          h('span',{className:'dsc-model-name'},
            h('b',null,model.model),
            h('small',null,`${model.provider} \u00b7 ${count(model.calls)} \u6b21\u8c03\u7528`),
            h('small',{className:'dsc-model-meta',title:'TPS = 输出 tokens / 流式生成时段；无流式记录时回退到步骤耗时'},`${tps} \u00b7 \u7f13\u5b58\u547d\u4e2d ${cacheHit(model)}`)),
          h('span',{className:'dsc-model-tokens'},
            h('b',null,compact(model.totalTokens)),
            h('small',null,'tokens')),
          h('span',{className:'dsc-model-cost'},
            h('b',null,cost),
            h('small',null,model.cost>0?pct(share):(model.invalid>0?'\u7528\u91cf\u4e0d\u5168':pending?'\u5f85\u8ba1\u4ef7':'\u2014'))),
          h('span',{className:'dsc-chev'},h(IconChevron,{size:12})),
          h('span',{className:'dsc-share','aria-hidden':'true'},h('i',{style:{width:`${Math.max(0,Math.min(100,share*100))}%`}}))),
        h('div',{className:'dsc-model-detail'},
          h('div',{className:'dsc-buckets'},[
            ['input','\u672a\u7f13\u5b58\u8f93\u5165'],
            ['cacheRead','\u7f13\u5b58\u8bfb\u53d6'],
            ['cacheWrite','\u7f13\u5b58\u5199\u5165'],
            ['output','\u8f93\u51fa'],
          ].map(([key,label])=>h('div',{className:'dsc-bucket',key},
            h('span',null,label),
            h('b',null,compact(model[key])),
            h('small',null,costLabel(model,model.costs[key])))))));
    }

    function WebRow({web}) {
      return h('details',{className:'dsc-model'},
        h('summary',{className:'dsc-model-row'},
          h('span',{className:'dsc-model-tag'},'WEB'),
          h('span',{className:'dsc-model-name'},h('b',null,'网页检索'),
            h('small',null,`搜索 ${count(web.search)} 次 · 抓取 ${count(web.fetch)} 次`)),
          h('span',{className:'dsc-model-cost'},h('b',null,'费用待核对'))),
        h('div',{className:'dsc-model-detail'},
          h('p',null,`成功的搜索调用共含 ${count(web.queries)} 条已知查询（每批去重）` +
            (web.unknownBatches ? `，另有 ${count(web.unknownBatches)} 批缺少查询数。` : '。')),
          h('p',null,'直接 Search / Fetch API 参考价 ¥0.005／请求。默认 HTTP 抓取免费。日志未标明每次调用使用的提供方，网页费用未计入合计。')));
    }
    //#endregion

    //#region screen
    let rateRowSeq=0;
    const emptyRateRow=()=>({id:`rate-${++rateRowSeq}`,key:'',input:'',cacheRead:'',cacheWrite:'',output:''});
    const rowsFromRates=rates=>Object.entries(rates??{}).map(([key,rate])=>({
      id:`rate-${++rateRowSeq}`,
      key,
      input:String(rate?.input??''),
      cacheRead:String(rate?.cacheRead??''),
      cacheWrite:String(rate?.cacheWrite??''),
      output:String(rate?.output??''),
    }));

    function RateEditor({rates,rateForm,suggestions}) {
      const [rows,setRows]=React.useState(()=>rowsFromRates(rates));
      const [open,setOpen]=React.useState(()=>new Set());
      const [message,setMessage]=React.useState('');
      React.useEffect(()=>{setRows(rowsFromRates(rates));setOpen(new Set());},[rates]);
      const change=(id,field,value)=>setRows(current=>current.map(row=>row.id===id?{...row,[field]:value}:row));
      const add=()=>{
        const row=emptyRateRow();
        setRows(current=>[...current,row]);
        setOpen(current=>new Set(current).add(row.id));
      };
      const remove=id=>{
        setRows(current=>current.filter(row=>row.id!==id));
        setOpen(current=>{const next=new Set(current);next.delete(id);return next;});
      };
      const toggle=id=>setOpen(current=>{
        const next=new Set(current);
        if(next.has(id))next.delete(id);else next.add(id);
        return next;
      });
      const rateSummary=row=>[row.input&&`输入 ${row.input}`,row.output&&`输出 ${row.output}`].filter(Boolean).join(' / ')||'展开填写单价';
      const number=(text,fallback)=>{
        if(text.trim()==='')return fallback;
        const value=Number(text);
        return Number.isFinite(value)&&value>=0?value:undefined;
      };
      const save=async()=>{
        const cleaned=rows.map(row=>({
          ...row,
          key:row.key.trim(),input:row.input.trim(),cacheRead:row.cacheRead.trim(),cacheWrite:row.cacheWrite.trim(),output:row.output.trim(),
        })).filter(row=>row.key||row.input||row.cacheRead||row.cacheWrite||row.output);
        const result={}; const errors=[]; const seen=new Set();
        cleaned.forEach((row,index)=>{
          const label=row.key||`第 ${index+1} 行`;
          if(!row.key.includes('/')||row.key.startsWith('/')||row.key.endsWith('/')){errors.push(`${label}：模型键需为 provider/model`);return;}
          if(seen.has(row.key)){errors.push(`${row.key}：模型重复`);return;}
          seen.add(row.key);
          const input=number(row.input,undefined), cacheRead=number(row.cacheRead,0);
          const cacheWrite=number(row.cacheWrite,input), output=number(row.output,undefined);
          if(input===undefined){errors.push(`${label}：输入价需为非负数字`);return;}
          if(cacheRead===undefined){errors.push(`${label}：缓存读取价需为非负数字`);return;}
          if(cacheWrite===undefined){errors.push(`${label}：缓存写入价需为非负数字`);return;}
          if(output===undefined){errors.push(`${label}：输出价需为非负数字`);return;}
          result[row.key]={input,cacheRead,cacheWrite,output};
        });
        if(errors.length){setMessage(errors[0]);return;}
        try{
          // Persist only departures from the built-in list, so a later release can
          // still refresh a default the user never changed.
          const custom=Object.fromEntries(Object.entries(result).filter(([key,rate])=>{
            const builtin=DEFAULT_RATES[key];
            return !builtin||['input','cacheRead','cacheWrite','output'].some(k=>rate[k]!==builtin[k]);
          }));
          const accepted=await rateForm.set('rates',JSON.stringify(custom));
          setMessage(accepted?'单价已保存，历史记录会按新价格重新计算':'保存失败，请重试');
          if(accepted){setRows(rowsFromRates(mergeRates(custom)));setOpen(new Set());}
        }catch(error){setMessage(error.message);}
      };
      const reset=async()=>{
        try{
           const accepted=await rateForm.set('rates','{}');
           if(accepted){setRows(rowsFromRates(DEFAULT_RATES));setOpen(new Set());}
          setMessage(accepted?'已清空自定义单价，恢复内置价':'保存失败，请重试');
        }catch(error){setMessage(error.message);}
      };
      const field=(row,key,label,placeholder='0')=>h('label',{className:'dsc-rate-field'},
        h('span',null,label),
        h('input',{type:'text',inputMode:'decimal',autoComplete:'off',spellCheck:false,value:row[key],placeholder,
          'aria-label':`${row.key||'新模型'} 的${label}`,
          onChange:event=>change(row.id,key,event.target.value)}));
      return h('div',{className:'dsc-rate-editor'},
        rows.length>0?h('div',{className:'dsc-rate-list'},rows.map(row=>{
          const isOpen=open.has(row.id);
          return h('div',{className:`dsc-rate-card${isOpen?' is-open':''}`,key:row.id},
            h('div',{className:'dsc-rate-head'},
              h('button',{type:'button',className:'dsc-rate-toggle','aria-expanded':isOpen,title:isOpen?'收起':'展开编辑',onClick:()=>toggle(row.id)},
                h('span',{className:'dsc-rate-chevron','aria-hidden':'true'},'›'),
                h('span',{className:'dsc-rate-name'},row.key||'新模型'),
                h('span',{className:'dsc-rate-summary'},rateSummary(row))),
              h('button',{type:'button',className:'dsc-rate-remove',title:'删除此模型','aria-label':`删除 ${row.key||'新模型'}`,onClick:()=>remove(row.id)},'×')),
            isOpen?h('div',{className:'dsc-rate-body'},
              h('label',{className:'dsc-rate-key'},
                h('span',null,'模型 provider/model'),
                h('input',{type:'text',value:row.key,list:'dsc-rate-models',placeholder:'qwen/qwen3.8-flash',spellCheck:false,autoComplete:'off',
                  onChange:event=>change(row.id,'key',event.target.value)})),
              h('div',{className:'dsc-rate-fields'},
                field(row,'input','输入'),
                field(row,'cacheRead','缓存读取'),
                field(row,'cacheWrite','缓存写入','同输入价'),
                field(row,'output','输出'))):null);
        })):
          h('p',{className:'dsc-rate-empty'},'还没有自定义模型。点击“添加模型”，填入 provider/model 和四项单价。'),
        h('datalist',{id:'dsc-rate-models'},suggestions.map(key=>h('option',{key,value:key}))),
        h('div',{className:'dsc-rate-actions'},
          h('button',{type:'button',className:'dsc-btn',onClick:add},'添加模型'),
          h('span',{className:'dsc-rate-spacer'}),
          h('button',{type:'button',className:'dsc-btn dsc-btn--primary',onClick:()=>void save()},'保存单价'),
          h('button',{type:'button',className:'dsc-btn',onClick:()=>void reset()},'清空自定义'),
          h('span',{className:'dsc-rate-msg',role:'status'},message)));
    }

    function useFormSnapshot(form) {
      const [snapshot, setSnapshot] = React.useState(() => form?.getSnapshot());
      React.useEffect(() => {
        if (!form) return undefined;
        const update = () => setSnapshot(form.getSnapshot());
        update();
        const dispose = form.subscribe(update);
        return typeof dispose === 'function' ? dispose : undefined;
      }, [form]);
      return snapshot;
    }

    function parseBalances(raw) {
      try {
        const data = JSON.parse(raw ?? '{}');
        return data && Array.isArray(data.providers) ? data : null;
      } catch { return null; }
    }

    const blankCustomBalance={label:'',url:'',apiKeyEnv:'',amount:'',currency:'',scale:'',authHeader:'',authScheme:''};
    // Show the saved JSON in plain inputs; an unreadable value stays an error the
    // operator can overwrite instead of silently reading as "not configured".
    function customBalanceDraft(raw) {
      if(!raw||!raw.trim())return {...blankCustomBalance};
      try {
        const data=JSON.parse(raw);
        return {
          label:typeof data.label==='string'?data.label:'',
          url:typeof data.url==='string'?data.url:'',
          apiKeyEnv:typeof data.apiKeyEnv==='string'?data.apiKeyEnv:'',
          amount:typeof data.map?.amount==='string'?data.map.amount:(typeof data.amountPath==='string'?data.amountPath:''),
          currency:typeof data.map?.currency==='string'?data.map.currency:(typeof data.currencyPath==='string'?data.currencyPath:''),
          scale:data.scale===undefined?'':String(data.scale),
          authHeader:typeof data.authHeader==='string'?data.authHeader:'',
          authScheme:typeof data.authScheme==='string'?data.authScheme:'',
        };
      } catch { return {...blankCustomBalance,invalid:true}; }
    }

    function CustomBalanceEditor({rateForm,config}) {
      const raw=typeof config?.value?.customBalance==='string'?config.value.customBalance:'';
      const [draft,setDraft]=React.useState(()=>customBalanceDraft(raw));
      const [message,setMessage]=React.useState('');
      React.useEffect(()=>{setDraft(customBalanceDraft(raw));},[raw]);
      const change=(field,value)=>setDraft(current=>({...current,[field]:value}));
      const save=async()=>{
        const spec={
          ...(draft.label.trim()?{label:draft.label.trim()}:{}),
          url:draft.url.trim(),
          ...(draft.apiKeyEnv.trim()?{apiKeyEnv:draft.apiKeyEnv.trim()}:{}),
          map:{amount:draft.amount.trim(),...(draft.currency.trim()?{currency:draft.currency.trim()}:{})},
          ...(draft.scale.trim()?{scale:Number(draft.scale)}:{}),
          ...(draft.authHeader.trim()?{authHeader:draft.authHeader.trim()}:{}),
          ...(draft.authScheme?{authScheme:draft.authScheme}:{}),
        };
        try{
          parseCustomBalance(JSON.stringify(spec)); // validate before persisting
          const accepted=await rateForm.set('customBalance',JSON.stringify(spec));
          setMessage(accepted?'已保存，5 分钟内刷新；也可在输入框执行 /provider-balance custom 立即查询':'保存失败，请重试');
        }catch(error){setMessage(error.message);}
      };
      const clear=async()=>{
        try{
           const accepted=await rateForm.set('customBalance','');
           if(accepted)setDraft(customBalanceDraft(''));
          setMessage(accepted?'已清除自定义余额接口':'保存失败，请重试');
        }catch(error){setMessage(error.message);}
      };
      const field=(key,label,placeholder)=>h('label',{className:'dsc-rate-field'},
        h('span',null,label),
        h('input',{type:'text',value:draft[key],placeholder,spellCheck:false,autoComplete:'off','aria-label':label,
          onChange:event=>change(key,event.target.value)}));
      return h('details',{className:'dsc-custom-balance'},
        h('summary',null,'自定义余额接口',h('small',null,raw.trim()?'已配置':'未配置')),
        h('div',{className:'dsc-rate-body'},
          h('p',{className:'dsc-rate-note'},'接口需支持 GET 并返回 JSON。'),
          h('div',{className:'dsc-rate-fields'},
            field('label','名称（可选）','Midecode'),
            field('url','URL','https://example.com/api/user/self'),
            field('apiKeyEnv','Key 环境变量名','MIDECODE_API_KEY'),
            field('amount','金额字段路径','data.balance'),
            field('currency','币种字段路径（可选）','data.currency'),
            field('scale','数值缩放（可选，默认 1）','1'),
            field('authHeader','鉴权头（可选）','Authorization'),
            field('authScheme','鉴权前缀（可选）','Bearer ')),
          h('div',{className:'dsc-rate-actions'},
            h('button',{type:'button',className:'dsc-btn dsc-btn--primary',onClick:()=>void save()},'保存接口'),
            h('button',{type:'button',className:'dsc-btn',onClick:()=>void clear()},'清除'),
            h('span',{className:'dsc-rate-msg',role:'status'},message))));
    }

    function BalancePanel({rateForm}) {
      const config = useFormSnapshot(rateForm);
      const data = parseBalances(config?.value?.balances);
      const rows = data?.providers ?? [];
      return h('section', {className: 'dsc-balances', 'aria-label': '厂商余额'},
        h('div', {className: 'dsc-section'},
          h('div', null,
            h('h2', null, '厂商余额'),
            h('p', null, data?.updatedAt ? `每 5 分钟自动更新 · ${clock(data.updatedAt)}` : '每 5 分钟自动更新 · 等待首次查询'))),
        rows.length
          ? h('div', {className: 'dsc-balance-list'}, rows.map(row =>
              h('div', {className: `dsc-balance-row${row.status === 'error' ? ' is-error' : ''}`, key: row.id},
                h('span', null, row.label),
                h('b', null, row.detail))))
          : h('p', {className: 'dsc-balance-empty'}, data ? '余额数据为空，稍后自动重试' : '等待 Host 更新余额…'),
        h(CustomBalanceEditor,{rateForm,config}));
    }

    const sheets=[['overview','总览'],['models','模型明细'],['wallet','余额'],['rates','单价']];
    const buckets=[['input','未缓存输入'],['cacheRead','缓存读取'],['cacheWrite','缓存写入'],['output','输出']];

    function Composition({summary}) {
      return h('div',{className:'dsc-composition'},
        h('h2',null,'费用构成'),
        h('div',{className:'dsc-band','aria-hidden':true},buckets.map(([key])=>
          summary.costs[key]>0?h('i',{key,'data-bucket':key,style:{flexGrow:summary.costs[key]/summary.cost}}):null)),
        h('dl',{className:'dsc-legend'},buckets.map(([key,label])=>h('div',{key},
          h('dt',null,h('i',{'data-bucket':key,'aria-hidden':true}),label),
          h('dd',null,money(summary.costs[key]))))));
    }

    function Dashboard({ledger,sessionId,rateForm,readAccountBalance}) {
      const state=useLedger(ledger);
      const [selectedPeriod,setPeriod]=React.useState('today');
      const period=selectedPeriod==='session'&&!sessionId?'today':selectedPeriod;
      const [sheet,setSheet]=React.useState('overview');
      const ledgerId=React.useId();
      const sheetTabs=sheets.filter(([key])=>key!=='rates'||rateForm);
      const panelProps=key=>({id:`${ledgerId}-${key}`,role:'tabpanel','aria-labelledby':`${ledgerId}-tab-${key}`,hidden:sheet!==key,tabIndex:0});
      function navigate(event,index) {
        const last=sheetTabs.length-1;
        const next={Home:0,End:last,ArrowLeft:(index+last)%sheetTabs.length,ArrowRight:(index+1)%sheetTabs.length}[event.key];
        if(next===undefined)return;
        event.preventDefault();
        setSheet(sheetTabs[next][0]);
        event.currentTarget.parentElement.querySelectorAll('[role="tab"]')[next]?.focus();
      }
      const [month,setMonth]=React.useState(()=>dateKey(Date.now()).slice(0,7));
      const [balanceState,refreshBalance]=useBalance(readAccountBalance);

      const today=dateKey(Date.now()), currentMonth=today.slice(0,7);
      const summary=ledger.summary(period==='today'?{day:today}:period==='month'?{month}:period==='session'?{sessionId}:{});
      const rateSuggestions=sheet==='rates'?[...new Set([...ledger.summary({}).models.map(model=>`${model.provider}/${model.model}`),...Object.keys(state.rates??{})])].sort():[];
      const balance=readBalance(balanceState);
      const loading=state.status==='loading';
      const unavailable=!state.updatedAt;
      const pending=summary.unpriced+summary.invalid;

      const chart=React.useMemo(()=>{
        if(sheet!=='overview')return {kind:'day',points:[],truncated:false};
        const slice=options=>ledger.summary(period==='session'?{...options,sessionId}:options);
        const currentHour=beijing(Date.now()).getUTCHours();
        const hourly=key=>Array.from({length:24},(_,slot)=>{
          const value=slice({day:key,hour:slot});
          return {key:`${key}:${slot}`,slot,axis:pad(slot),title:`${key} ${pad(slot)}:00`,cost:knownCost(value),label:costLabel(value),calls:value.calls,tokens:value.totalTokens,now:key===today&&slot===currentHour};
        });
        if(period==='today')return {kind:'hour',points:hourly(today),truncated:false};
        if(period==='month'){
          // A current month ends today; past months show their full calendar.
          const length=month===currentMonth?Number(today.slice(8,10)):daysInMonth(month);
          return {kind:'day',truncated:false,points:Array.from({length},(_,index)=>{
            const key=`${month}-${pad(index+1)}`, value=ledger.summary({day:key});
            return {key,axis:String(index+1),title:key,cost:knownCost(value),label:costLabel(value),calls:value.calls,tokens:value.totalTokens,now:key===today};
          })};
        }
        if(summary.days.length===0)return {kind:'day',points:[],truncated:false};
        if(summary.days.length===1)return {kind:'hour',points:hourly(summary.days[0].day),truncated:false};
        const window=dailyWindow(summary.days.map(entry=>entry.day));
        return {kind:'day',truncated:window.truncated,points:window.days.map(key=>{
          const value=slice({day:key});
          return {key,axis:dayAxis(key),title:key,cost:knownCost(value),label:costLabel(value),calls:value.calls,tokens:value.totalTokens,now:key===today};
        })};
      },[sheet,period,month,currentMonth,today,summary,ledger,sessionId]);

      const periodLabel=period==='today'?dayText(today):period==='month'?monthText(month):period==='session'?'本会话费用':'全部费用';

      const rangeTabs=[['today','\u4eca\u65e5'],['month','\u6708\u5ea6'],['all','\u5168\u90e8'],...(sessionId?[['session','\u672c\u4f1a\u8bdd']]:[])];
      const ratio=state.progress&&state.progress.total?state.progress.done/state.progress.total:null;
       const indexNote=state.stats?`复用 ${count(state.stats.reused)} 个会话，更新 ${count(state.stats.indexed)} 个`:`${count(state.sessions-state.failures.length)}/${count(state.sessions)} 个会话`;
       const statusText=state.status==='error'?'更新失败，请检查连接'
         :loading?(state.progress?`正在同步索引 ${state.progress.done} / ${state.progress.total}`:'正在同步用量索引')
         :state.updatedAt?`${clock(state.updatedAt)} 更新`:'';

      const balanceNote=balance
        ?`${balanceState.stale?'\u66f4\u65b0\u5931\u8d25\uff0c\u4e3a\u4e0a\u6b21\u7ed3\u679c \u00b7 ':''}\u5145\u503c ${balanceMoney(balance.topped,balance.currency)} \u00b7 \u8d60\u9001 ${balanceMoney(balance.granted,balance.currency)}`
        :balanceState.status==='loading'?'\u6b63\u5728\u67e5\u8be2\u4f59\u989d'
        :balanceState.body?.reason==='unconfigured'?'\u672a\u767b\u5f55 Harness \u8d26\u6237'
        :'\u4f59\u989d\u67e5\u8be2\u5931\u8d25';

      const exportData=event=>{
        const url=URL.createObjectURL(new Blob([toCSV(summary)],{type:'text/csv;charset=utf-8'}));
        const doc=event.currentTarget.ownerDocument;
        const anchor=doc.createElement('a');
        anchor.href=url;
        anchor.download=`deepseek-usage-${period==='month'?month:period==='today'?today:period}.csv`;
        doc.body.appendChild(anchor);anchor.click();anchor.remove();
        setTimeout(()=>URL.revokeObjectURL(url),1000);
      };

      const alerts=[];
      if(state.status==='error')alerts.push(['error',`\u66f4\u65b0\u5931\u8d25\uff1a${state.error??'\u8bf7\u68c0\u67e5\u8fde\u63a5\u540e\u91cd\u8bd5'}`]);
      if(state.failures.length>0)alerts.push(['warn',`${count(state.failures.length)} \u4e2a\u4f1a\u8bdd\u672a\u80fd\u8bfb\u53d6\uff0c\u7edf\u8ba1\u4ec5\u542b\u5176\u4f59\u4f1a\u8bdd`]);
      const pendingParts=[];
      if(summary.unpriced>0)pendingParts.push(`${count(summary.unpriced)} 次调用缺少单价`);
      if(summary.invalid>0)pendingParts.push(`${count(summary.invalid)} 次尝试缺少完整用量`);
      if(summary.web.requests)pendingParts.push('网页工具费用待核对');
      if(pendingParts.length>0)alerts.push(['muted',pendingParts.join('，')]);

      const hasModels=summary.models.length>0||summary.web.requests>0;
      const hasUsage=summary.calls+summary.web.requests>0;

      return h('section',{className:'dsc','aria-label':'\u7528\u91cf\u8ba1\u8d39','aria-busy':loading},
        h('header',{className:'dsc-head'},
          h('div',{className:'dsc-head-main'},
            h('h1',null,'用量账本'),
             h('p',{className:`dsc-status${state.status==='error'?' is-error':''}`,title:indexNote,'aria-live':loading?'polite':undefined},statusText)),
          h('div',{className:'dsc-actions'},
            h(IconButton,{label:loading?'\u6b63\u5728\u5237\u65b0':'\u5237\u65b0',disabled:loading,onClick:()=>{void ledger.refresh({forceVerify:true});void refreshBalance();}},
              h(IconRefresh,{className:loading?'is-spinning':''})),
             (sheet==='overview'||sheet==='models')?h(IconButton,{label:'导出当前账期 CSV',disabled:unavailable||loading,onClick:exportData},h(IconDownload)):null)),

        h('div',{className:'dsc-sheet-tabs',role:'tablist','aria-label':'账本导航'},sheetTabs.map(([key,label],index)=>
          h('button',{key,id:`${ledgerId}-tab-${key}`,type:'button',role:'tab','aria-selected':sheet===key,
            'aria-controls':`${ledgerId}-${key}`,tabIndex:sheet===key?0:-1,onClick:()=>setSheet(key),onKeyDown:event=>navigate(event,index)},label))),
        h('div',{className:'dsc-scope',hidden:sheet!=='overview'&&sheet!=='models'},
          h('div',{className:'dsc-tabs',role:'group','aria-label':'\u7edf\u8ba1\u8303\u56f4'},rangeTabs.map(([id,label])=>
            h('button',{key:id,type:'button',className:'dsc-tab','aria-pressed':period===id,onClick:()=>setPeriod(id)},label))),
          period==='month'?h('label',{className:'dsc-month'},
            h('span',null,'\u6708\u4efd'),
            h('input',{type:'month',value:month,max:currentMonth,'aria-label':'\u9009\u62e9\u7edf\u8ba1\u6708\u4efd',onChange:event=>{if(/^\d{4}-\d{2}$/.test(event.target.value))setMonth(event.target.value);}})):null),

        loading?h('progress',{className:'dsc-progress',max:1,value:ratio??undefined,'aria-label':'读取用量进度'}):null,
        h('section',panelProps('overview'),h('div',{className:'dsc-panel'},
          h('div',{className:'dsc-hero'},
            h('div',{className:'dsc-hero-main'},
              h('div',{className:'dsc-eyebrow'},periodLabel),
              h('div',{className:'dsc-value'},
                unavailable||pricingStatus(summary)==='unknown'?null:h('span',{className:'dsc-cur'},pricingStatus(summary)==='partial'?'已计价 ¥':'¥'),
                h('b',null,unavailable?DASH:pricingStatus(summary)==='unknown'?'待核对':amount(summary.cost))),
              h('div',{className:'dsc-meta'},
                h('span',null,h('b',null,unavailable?DASH:count(summary.calls)),' \u6b21\u8c03\u7528'),
                h('span',null,h('b',null,unavailable?DASH:compact(summary.totalTokens)),' tokens'),
                h('span',null,'\u7f13\u5b58\u547d\u4e2d ',h('b',null,unavailable?DASH:cacheHit(summary))),
                summary.web.requests>0?h('span',null,h('b',null,count(summary.web.requests)),' \u6b21\u68c0\u7d22'):null,
                pending>0?h('span',{className:'is-warn'},h('b',null,count(pending)),' \u6b21\u672a\u8ba1\u5165'):null))),
          !unavailable&&knownCost(summary)!==null&&summary.cost>0?h(Composition,{summary}):null,
          chart.points.length>0&&hasUsage&&knownCost(summary)!==null?h(Trend,{kind:chart.kind,points:chart.points,truncated:chart.truncated}):
            h('p',{className:'dsc-trend-empty'},unavailable?'读取用量后显示趋势':hasUsage?'等待可计价记录以绘制趋势':'当前账期暂无用量记录'))),

        alerts.length>0?h('div',{className:'dsc-alerts',hidden:sheet!=='overview'&&sheet!=='models'},alerts.map(([tone,text])=>
          h('p',{key:text,className:`dsc-alert is-${tone}`},text))):null,

        h('section',panelProps('models'),hasModels?h('div',null,
          h('div',{className:'dsc-section'},
            h('div',null,
              h('h2',null,'\u6a21\u578b\u660e\u7ec6'),
              h('p',null,`${count(summary.calls)} \u6b21\u8c03\u7528 \u00b7 ${compact(summary.totalTokens)} tokens${summary.web.requests>0?` \u00b7 ${count(summary.web.requests)} \u6b21\u68c0\u7d22`:''}`)),
            h('strong',null,unavailable?DASH:costLabel(summary))),
          h('div',{className:'dsc-models'},
            summary.models.map(model=>h(ModelRow,{key:`${model.provider}/${model.model}`,model,total:summary.cost})),
            summary.web.requests>0?h(WebRow,{key:'web',web:summary.web}):null))
          :h('div',{className:'dsc-empty'},h(IconEmpty),
            h('p',null,state.status==='error'?'\u6682\u65f6\u65e0\u6cd5\u8bfb\u53d6\u7528\u91cf':unavailable?'\u6b63\u5728\u8bfb\u53d6\u672c\u5730\u4f1a\u8bdd':'\u8fd9\u4e2a\u65f6\u6bb5\u8fd8\u6ca1\u6709\u7528\u91cf'),
             h('small',null,state.status==='error'?'检查连接后可点击右上角刷新。':unavailable?'读取完成后会自动显示统计。':'完成一次模型调用后，刷新即可查看。'))),
        rateForm?h('section',{...panelProps('rates'),className:'dsc-pricing'},
          h('div',{className:'dsc-section'},
            h('div',null,
              h('h2',null,'模型单价')),
            h('span',{className:'dsc-rate-unit'},'元 / 百万 tokens')),
          h(RateEditor,{rates:state.rates??{},rateForm,suggestions:rateSuggestions})):null,

        h('section',panelProps('wallet'),
          h('div',{className:'dsc-account'},h('div',null,h('h2',null,'Harness 账户余额'),h('p',null,balanceNote)),
            h('strong',null,balance?balanceMoney(balance.total,balance.currency):DASH)),
          rateForm?h(BalancePanel,{rateForm}):null),

        h('footer',{className:'dsc-foot',hidden:sheet!=='rates'},
          h('div',{className:'dsc-foot-line'},
            h('span',null,`\u91d1\u989d\u4e3a\u4f30\u7b97 \u00b7 \u4ef7\u683c\u5feb\u7167 ${PRICE_VERSION}`),
            h('a',{href:PRICE_SOURCE,target:'_blank',rel:'noreferrer'},'\u5b98\u65b9\u4ef7\u683c\u8868 \u2197')),
          h('details',{className:'dsc-more'},
            h('summary',null,'\u8ba1\u4ef7\u89c4\u5219'),
            h('div',{className:'dsc-prose'},
              h('p',null,'\u6bcf\u6b21\u8c03\u7528\u6309\u5b9e\u9645 token \u7528\u91cf \u00d7 \u5b98\u65b9\u5355\u4ef7\u8ba1\u4ef7\u3002\u5317\u4eac\u65f6\u95f4\u5468\u4e00\u81f3\u5468\u4e94 09:00\u201312:00\u300114:00\u201318:00 \u4e3a\u9ad8\u5cf0\uff0c\u5176\u4f59\u65f6\u6bb5\u3001\u5468\u672b\u4e0e\u6cd5\u5b9a\u8282\u5047\u65e5\u6309\u9ad8\u5cf0\u4ef7\u7684\u4e00\u534a\u8ba1\u4ef7\u3002\u5206\u53c9\u7ee7\u627f\u7684\u5386\u53f2\u4e0d\u91cd\u590d\u8ba1\u8d39\uff0c\u91cd\u8bd5\u5355\u72ec\u8ba1\u6b21\u3002'),
              h('p',null,'Messages 搜索按模型 token 计费，日志只记录辅助请求，缺少实际用量。直接 Search / Fetch API 及其他网页提供方的费用请核对账单。')),
)));
    }
    //#endregion

    //#region composer popover
    function CostBubble({ledger,sessionId,readAccountBalance}) {
      const state=useLedger(ledger,15000);
      const [balanceState,refreshBalance]=useBalance(readAccountBalance);
      const summary=ledger.summary({sessionId});
      const today=ledger.summary({day:dateKey(Date.now())});
      const balance=readBalance(balanceState);
      const balanceText=balance?balanceMoney(balance.total,balance.currency)
        :balanceState.status==='loading'?'\u2026'
        :balanceState.body?.reason==='unconfigured'?'\u672a\u767b\u5f55'
        :balanceState.status==='error'?'\u67e5\u8be2\u5931\u8d25'
        :DASH;
      const ready=state.updatedAt;
      const loading=state.status==='loading';
      const pending=summary.unpriced+summary.invalid;
      const notes=[];
      if(state.status==='error')notes.push(ready?'\u66f4\u65b0\u5931\u8d25\uff0c\u663e\u793a\u4e0a\u6b21\u7ed3\u679c':'\u66f4\u65b0\u5931\u8d25\uff0c\u8bf7\u68c0\u67e5\u8fde\u63a5');
      if(summary.web.requests)notes.push('网页工具费用待核对，未计入合计');
      if(pending>0){
        const parts=[];
        if(summary.unpriced>0)parts.push(`${count(summary.unpriced)} 次调用缺少单价`);
        if(summary.invalid>0)parts.push(`${count(summary.invalid)} 次尝试缺少完整用量`);
        notes.push(`${parts.join('，')}；金额仅含可计价部分`);
      }
      // Cache writes only exist for providers/models that report them; a zero
      // row for everyone else is noise. Show it when this session produced some.
      const buckets=[
        ['input','\u672a\u7f13\u5b58\u8f93\u5165'],
        ['cacheRead','\u7f13\u5b58\u8bfb\u53d6'],
        ['cacheWrite','\u7f13\u5b58\u5199\u5165'],
        ['output','\u8f93\u51fa'],
      ].filter(([key])=>key!=='cacheWrite'||summary.cacheWrite>0);
      return h('div',{className:'dsc-pop-body'},
        h('div',{className:'dsc-pop-head'},
          h('span',{className:'dsc-pop-title'},h(IconCost,{size:14}),'\u672c\u4f1a\u8bdd\u6d88\u8d39'),
          h('b',{className:'dsc-pop-cost'},ready?costLabel(summary):DASH)),
        h('div',{className:'dsc-pop-sub'},
          h('span',null,`\u4eca\u65e5 ${ready?costLabel(today):DASH}`),
          h('i',null,'\u00b7'),
          h('span',{title:balanceState.stale?'\u4f59\u989d\u5237\u65b0\u5931\u8d25\uff0c\u663e\u793a\u4e0a\u6b21\u7ed3\u679c':undefined},`\u4f59\u989d ${balanceText}`)),
        h('div',{className:'dsc-pop-rule','aria-hidden':'true'}),
        h('div',{className:'dsc-pop-rows'},buckets.map(([key,label])=>
          h('div',{className:'dsc-pop-row',key},
            h('span',null,label),
            h('b',null,ready?`${count(summary[key])} tok`:DASH),
            h('small',null,ready?costLabel(summary,summary.costs[key]):DASH)))),
        summary.web.requests>0?h('div',{className:'dsc-pop-row'},
          h('span',null,'\u7f51\u9875\u68c0\u7d22'),
          h('b',null,`${count(summary.web.requests)} \u6b21`),
          h('small',null,'费用待核对')):null,
        notes.length>0?h('p',{className:'dsc-pop-note'},notes.join('\uff1b')):null,
        h('div',{className:'dsc-pop-rule','aria-hidden':'true'}),
        h('div',{className:'dsc-pop-foot'},
          h('span',null,ready?h(React.Fragment,null,
            h('b',null,count(summary.calls)),' \u6b21\u8c03\u7528',
            h('i',null,'\u00b7'),
            `\u7f13\u5b58\u547d\u4e2d ${cacheHit(summary)}`,
            h('i',null,'\u00b7'),
            clock(state.updatedAt)):(loading?'\u6b63\u5728\u8bfb\u53d6\u7528\u91cf\u2026':'\u5c1a\u672a\u8bfb\u53d6\u7528\u91cf')),
          h('button',{type:'button',className:'dsc-pop-refresh',title:'\u5237\u65b0','aria-label':'\u5237\u65b0\u7528\u91cf',disabled:loading,onClick:()=>{void ledger.refresh({forceVerify:true});void refreshBalance();}},
            h(IconRefresh,{className:loading?'is-spinning':''}))));
    }

    function CostDock({ledger,sessionId,useProjection,readAccountBalance,useDocumentPortal,useDocumentViewport}) {
      const state=React.useSyncExternalStore(ledger.subscribe,ledger.getSnapshot,ledger.getSnapshot);
      const [open,setOpen]=React.useState(false);
      const [popId]=React.useState(()=>`session-cost-popover-${++popoverSeq}`);
      const trigger=React.useRef(null);
      const usage=useProjection('tokenUsage');
      const active=usage&&Object.values(usage).some(value=>typeof value==='number'&&value>0);
      const signature=JSON.stringify(usage??null);
      React.useEffect(()=>{if(active)ledger.refreshSoon();},[ledger,signature,active]);
      const close=React.useCallback(()=>setOpen(false),[]);

      const today=ledger.summary({day:dateKey(Date.now())});
      const session=ledger.summary({sessionId});
      const ready=state.updatedAt;
      const title=ready?`\u672c\u4f1a\u8bdd ${costLabel(session)}\uff1b\u4eca\u65e5 ${costLabel(today)}`:'\u7528\u91cf\u8ba1\u8d39';

      return h(React.Fragment,null,
        h('span',{className:'dsc-anchor'},
          h('button',{ref:trigger,type:'button',className:'dsc-pill','aria-haspopup':'dialog','aria-expanded':open,'aria-controls':popId,title,onClick:()=>setOpen(value=>!value)},
            h(IconCost,{size:13}),
            h('b',null,ready?costLabel(session):'\u7528\u91cf'),
            ready?h('i',null,'\u00b7'):null,
            ready?h('span',{className:'dsc-pill-sub'},`\u4eca\u65e5 ${costLabel(today)}`):null)),
        open?h(Popover,{id:popId,anchorRef:trigger,useDocumentPortal,useDocumentViewport,label:'\u672c\u4f1a\u8bdd\u6d88\u8d39',onClose:close},
          h(CostBubble,{ledger,sessionId,readAccountBalance})):null);
    }
    //#endregion

    return {inject:['slots','locale','remote','remote.session','configForms'],apply(ctx){
      const transport=window.__DSH_TRANSPORT__;
      const fetchIndex=typeof transport?.fetch==='function'?transport.fetch.bind(transport):globalThis.fetch?.bind(globalThis);
      const ledger=createLedger(ctx.remote.session,fetchIndex);
      const readAccountBalance=async()=>{
        const account=ctx.get('remote.account');
        if(!account?.getBalance)return {ok:false,reason:'unconfigured'};
        const locale=ctx.locale.getSnapshot().active;
        const client=ctx.get('accountUi')?.clientMetadata?.(locale) ?? {
          version:hostVersion(globalThis.__DSH_BOOT__), locale, timezoneOffsetSeconds:-new Date().getTimezoneOffset()*60,
        };
        return normalizeBalance(await account.getBalance(client));
      };
      const rateForm=ctx.configForms.get('session-cost');
      let lastRates;
      const updateRates=()=>{
        const raw=rateForm.getSnapshot().value?.rates??'{}';
        if(raw===lastRates)return;
        lastRates=raw;
        // A profile may have saved an older rates string; defaults still apply.
        ledger.setRates(effectiveRates(raw));
      };
      ctx.effect(()=>rateForm.subscribe(updateRates));updateRates();
      ctx.effect(()=>()=>ledger.dispose());
      ctx.effect(()=>ctx.locale.register(NS,{zh:{title:'\u7528\u91cf\u8ba1\u8d39'},en:{title:'Usage & billing'}}));
      ctx.effect(()=>{const style=document.createElement('style');style.dataset.plugin='@local/session-cost';style.textContent=CSS;document.head.appendChild(style);return()=>style.remove();});
      ctx.slots.inject('settings.section',()=>ctx.slots.register({name:'settings.section',id:'session-cost',order:6,locale:NS,label:()=>ctx.locale.bind(NS)('title'),inject:()=>({ledger,rateForm,readAccountBalance})},Dashboard));
      ctx.slots.inject('settings.section.icon',()=>ctx.slots.register({name:'settings.section.icon',id:'session-cost'},IconCost));
      ctx.slots.inject('conversation.composer.dock',()=>ctx.slots.register({name:'conversation.composer.dock',id:'cost',order:2,locale:NS,inject:sessionId=>({ledger,sessionId,readAccountBalance})},CostDock));
    }};
  },
});
