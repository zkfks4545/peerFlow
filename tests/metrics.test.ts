import {it,expect} from "vitest";
import {summarize} from "../packages/adapters/metrics.js";

const start={type:"TurnInput",who:"codex",ms:10};
const end={...start,type:"TurnCompleted",ms:100};
const usage={...start,type:"UsageReported",turnId:"turn",input:3,output:2,cache:40};
const update={...start,type:"ContextReported",cumulative:30};
it("separates overlapping roles, counts distinct context updates and omits raw inputs",()=>{
  const tool={...start,type:"ToolCallStarted",tool:"mcp__peerflow__revise",bytes:123,text:"private"};
  const result=summarize([start,tool,update,update,{...update,cumulative:77},
    {...start,who:"claude",ms:20},usage,usage,{...usage,who:"claude"},
    {...end,who:"claude",ms:90},end]);
  expect(result).toMatchObject({complete:true,codexRequests:2,net:10,total:90,endMs:100,turns:[
    {stage:"revision",elapsedMs:90,requestBytes:123,net:5,cache:40},
    {provider:"claude",elapsedMs:70,codexRequests:null}]});
  expect(JSON.stringify(result)).not.toContain("private");
});
it("keeps incomplete and legacy metrics unknown",()=>{
  for (const events of [[start,end],[start,usage],[start,{...usage,unreported:true},end]]) {
    expect(summarize(events)).toMatchObject({complete:false,net:null,total:null,codexRequests:null});
  }
  expect(summarize([start,usage,end])).toMatchObject({net:5,total:45,codexRequests:null,turns:[{requestBytes:null,responseBytes:null}]});
});
