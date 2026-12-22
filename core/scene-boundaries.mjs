// 请求窗口只控制输入大小，不构成场景边界。
export function validateSceneCuts(value,allowed){
  if(value&&Object.hasOwn(value,'checks')){
    if(!Array.isArray(value.checks))throw Error('边界 checks 必须是数组');
    const candidates=[];
    for(const row of value.checks){
      if(!row||typeof row.newScene!=='boolean')throw Error('边界 newScene 必须是布尔值');
      if(!Number.isInteger(row.cut)||!Number.isInteger(row.next)||row.next!==row.cut+1)throw Error('边界两侧必须为相邻原文句号');
      if(row.newScene?!['时间','地点','独立行动线','同地新事件'].includes(row.change):row.change!=='连续')throw Error('边界类型与新场景判定矛盾');
      candidates.push(row.cut);
    }
    validateSceneCuts({cuts:candidates},allowed);
    return value.checks.filter(row=>row.newScene).map(row=>row.cut);
  }
  if(!value||!Array.isArray(value.cuts))throw Error('切点 cuts 必须是数组');
  let previous=-Infinity;
  for(const cut of value.cuts){
    if(!Number.isInteger(cut)||!allowed.has(cut))throw Error('切点不是允许的原文句号：'+cut);
    if(cut<=previous)throw Error('切点必须严格递增且不能重复');previous=cut;
  }
  return value.cuts;
}

export async function modelSceneCuts(sentences,{chat,template='',maxChars=4000,onBatch=()=>{}}={}){
  if(!Number.isFinite(maxChars)||maxChars<1)throw Error('场景输入字数上限无效');
  const cuts=new Set();let start=0,batchSentenceLimit=Infinity,reductions=0;
  while(start<sentences.length){
    const batch=[];let chars=0;
    for(let i=start;i<sentences.length;i++){
      if(batch.length>=batchSentenceLimit)break;
      const row=sentences[i],length=String(row.text||'').length;
      if(length>Math.max(maxChars,12000))throw Error('单句过长，请先检查句子编号：S'+row.n);
      if(batch.length&&chars+length>maxChars)break;
      batch.push(row);chars+=length;
    }
    const previous=sentences[start-1];
    const allowed=new Set(batch.map(row=>row.n));if(previous)allowed.add(previous.n);
    const context=sentences.slice(Math.max(0,start-2),start).map(row=>`[前文参考 S${row.n}] ${String(row.text||'').slice(-1000)}`).join('\n');
    const next=sentences.slice(start+batch.length,start+batch.length+2).map(row=>`[后文参考 S${row.n}，禁止作为切点] ${String(row.text||'').slice(0,1000)}`).join('\n');
    const allowedDescription=`【允许切点编号】${[...allowed].sort((a,b)=>a-b).join(', ')}。cuts 只能从此表选择，不能返回后文参考的编号。`;
    const prompt=[template,'【任务】审核真实叙事场景边界：时空跳跃或独立行动线切换。情节起伏、话题改变和同一现场的叙述焦点变化，不等于新场景。输出 checks，先给 change 分类，再填一致的 newScene 布尔判定；切点数组由程序生成，不输出分析说明。',
      '连续叙述必须允许 cuts:[]；不要因为输入批次结束、句数或字数而切分。',
      '换说话人、一般人物进出、心理描写或同一动作的延续，不单独构成转场。短场可以保留，长的连续场景也可以完整保留。',
      '保持问答、动作与紧接着的反应、入场落座与开口交谈、正文与章尾收束的连续性。标题和新现场开场介绍不能单独切成一场；新现场的介绍应跟随后续事件。',
      '最后一场由程序自动收尾，无需输出终止切点。末句回答、告辞、共同离开、远景收束和卷终标记不能因位于章尾另切一场。同时发生在不同现场的独立行动线仍应分别切开。',
      previous?`若本批第一句就是新场景，允许返回上一句编号 ${previous.n}。除此之外只能返回本批句号。`:'这是本章开头，不要在第一句之前创建空场景。',
      allowedDescription,
      '切点表示前一场的最后一句，不能返回下一场的起始句号；若参考区首句发生转场，应返回本批最后一句的编号。',
      '只有后续参考明确显示转场时，才能在本批末尾切开。参考句不能作为本批切点。',
      '【上批末尾参考】',context||'（无）','【本批待判句子：完整原文】',batch.map(row=>`${row.n}. ${row.text}`).join('\n'),
      '【后续参考】',next||'（章末：后面没有新场景，不能输出本章闭合切点）',allowedDescription,'只返回 JSON 的 checks，不输出 evidence 或分析。newScene=false 时 change 必须为“连续”；true 时只能是“时间”“地点”“独立行动线”“同地新事件”之一。标题不是旧场景，卷终不是新场景。整批连续直接返回 {"checks":[]}。程序只保留 true 项，不需要你列 cuts。'].join('\n');
    let decisions,feedback='',lastValidationError;
    for(let attempt=0;attempt<2;attempt++){
      const response=await chat(prompt+feedback);if(response?.ok===false)throw Error(response.error||'场景模型调用失败');
      const raw=String(response?.content??response?.text??'');
      try{const value=JSON.parse(raw.slice(raw.indexOf('{'),raw.lastIndexOf('}')+1));decisions=validateSceneCuts(value,allowed);break;}
      catch(error){lastValidationError=error;feedback='\n上次输出校验失败：'+error.message+'。'+allowedDescription+'只返回合法的 JSON，newScene 和 change 必须一致；连续内容可以返回 {"checks":[]}。';}
    }
    if(decisions===undefined){
      if(batch.length>4&&reductions<2){batchSentenceLimit=Math.ceil(batch.length/2);reductions++;continue;}
      throw Error('场景切点校验失败：'+lastValidationError.message);
    }
    for(const cut of decisions)cuts.add(cut);
    start+=batch.length;batchSentenceLimit=Infinity;reductions=0;onBatch({done:start,total:sentences.length});
  }
  return [...cuts].sort((a,b)=>a-b);
}

export function toSceneRanges(chapter,sentences,cuts,source='model'){
  if(!sentences.length)return [];
  const positions=new Map(sentences.map((row,index)=>[row.n,index]));
  if(positions.size!==sentences.length)throw Error('原文句号重复');
  for(let i=1;i<sentences.length;i++)if(sentences[i].n!==sentences[i-1].n+1)throw Error('章内句号不连续，请先检查内容编号');
  validateSceneCuts({cuts},new Set(positions.keys()));
  const ranges=[];let start=0;
  for(const cut of cuts){const end=positions.get(cut);if(end<start)continue;ranges.push([start,end]);start=end+1;}
  if(start<sentences.length)ranges.push([start,sentences.length-1]);
  return ranges.map(([from,to],index)=>({chapterId:chapter.id,chapterTitle:chapter.title||'',from:'S'+sentences[from].n,to:'S'+sentences[to].n,sentences:to-from+1,source,order:index+1}));
}
