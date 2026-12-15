"""Exercise the HTML frame without loading real user sessions. Requires Playwright + Chrome."""

import json
import os
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parent
CONTEXT = (
    json.loads((ROOT / "orca-plugin.json").read_text())["id"] == "context-insights"
)
MOCK = """
const listeners = {},now=Date.now(),sessionId="12345678-0123-4567-9876-0123456789ab";
const live=Array.from({length:128},(_,i)=>({workspaceId:"ws",title:"Review module "+(i+1),terminalId:"t"+i,
agent:i%2?"claude":"codex",sessionId:i?"s"+i:sessionId,hostId:"local",state:i===1?"blocked":i<10?"working":"done",stateStartedAt:now-i*85000}));
const sessions=live.map((r,i)=>({...r,totalTokens:3500+i*204,createdAt:now-i*3800000-500,updatedAt:now-i*2600000,messageCount:12}));
window.orca={locale:"zh-CN",on:(event,fn)=>listeners[event]=fn,host:{call:async()=>({value:null})},plugin:{request:async(name)=>{
if(name==="detail")return {error:"unlisted"};
return {spaces:[{id:"ws",name:"Checkout",project:"Commerce",scanned:true}],live,sessions,warnings:[],at:now,truncated:false}
}}};
window.update=()=>{live[1].state="done";listeners['agent.status.changed']({})}
"""
TRACE = [
    {
        "type": "user",
        "timestamp": 100,
        "message": {"role": "user", "content": "<img src=x onerror=alert(1)>"},
    },
    {
        "type": "assistant",
        "timestamp": 1000,
        "message": {
            "role": "assistant",
            "content": [
                {
                    "type": "tool_use",
                    "name": "Read",
                    "input": {"file_path": "example.ts"},
                    "id": "a",
                }
            ],
            "usage": {
                "input_tokens": 30,
                "output_tokens": 4,
                "cache_read_input_tokens": 10,
            },
        },
    },
    {
        "type": "user",
        "timestamp": 1200,
        "message": {
            "role": "user",
            "content": [{"type": "tool_result", "tool_use_id": "a", "content": "ok"}],
        },
    },
    {"type": "context/compact", "timestamp": 1250},
    {
        "type": "assistant",
        "timestamp": 1500,
        "message": {
            "role": "assistant",
            "content": [
                {
                    "type": "tool_use",
                    "name": "Agent",
                    "input": {"description": "Check files"},
                    "id": "b",
                }
            ],
            "usage": {"input_tokens": 22, "output_tokens": 6},
        },
    },
]
with sync_playwright() as pw:
    b = pw.chromium.launch(channel=os.getenv("BROWSER_CHANNEL", "chrome"))
    page = b.new_page(viewport={"width": 392, "height": 870}, color_scheme="dark")
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.set_default_timeout(3500)

    def route(r):
        name = r.request.url.split("/")[-1]
        if name not in (
            "panel.html",
            "panel.css",
            "ui.mjs",
            "panel.mjs",
            "analysis.mjs",
        ):
            return r.abort()
        r.fulfill(
            path=ROOT / name,
            content_type="text/javascript"
            if name.endswith(".mjs")
            else "text/" + name.split(".")[-1],
        )

    page.route("**/*", route)
    page.add_init_script(MOCK)
    page.goto("http://localhost/panel.html")

    def act(key, val=None):
        page.locator(
            '[data-act="'
            + key
            + '"]'
            + ("" if val is None else '[data-v="' + val + '"]')
        ).first.click()

    def fit():
        assert page.evaluate("document.documentElement.scrollWidth<=innerWidth+1")

    def shot(k):
        if "SHOT_DIR" in os.environ:
            page.screenshot(
                path=str(
                    Path(os.environ["SHOT_DIR"])
                    / (("context" if CONTEXT else "captain") + k + ".png")
                ),
                full_page=True,
            )

    expect(page.locator("main")).to_contain_text("128")
    act("language")
    expect(page.locator("main")).to_contain_text("Refresh")
    expect(page.locator("h1")).to_have_text("Context Insights")
    act("language")
    act("refresh")
    fit()
    shot("-home")
    if CONTEXT:
        act("period", "7")
        page.locator(".chart button:enabled").last.click()
        act("period", "0")
        act("section", "settings")
        act("time")
        act("section", "fleet")
        act("section", "overview")
    else:
        act("filter", "waiting")
        act("filter", "")
        act("project")
        assert page.locator(".branch").count() == 5
        shot("-map")
        act("page", "1")
        act("tab", "timeline")
        act("tab", "network")
    page.locator('[data-field="q"]').fill("Review module 128")
    expect(page.locator('[data-act="session"]')).to_have_count(1)
    act("session")
    fit()
    act("back")
    page.locator('[data-field="q"]').fill("Review module 1")
    page.locator('[data-act="session"]').filter(
        has=page.get_by_text("Review module 1", exact=True)
    ).first.click()
    act("local")
    expect(page.locator("main")).to_contain_text("未找到")
    act("forget")
    page.evaluate(
        """() => {const orig=window.orca.plugin.request; window.orca.plugin.request=async(n,...args)=> n==="detail" ? {detail:{steps:[],parts:[],turns:0,changes:[],files:[],delegates:[],calls:[]}}:orig(n,...args)}"""
    )
    act("local")
    expect(page.locator("main")).to_contain_text("仅读取当前会话")
    act("forget")
    act("back")
    page.locator("#file").set_input_files(
        {
            "name": "trace.jsonl",
            "mimeType": "application/json",
            "buffer": "\n".join(map(json.dumps, TRACE)).encode(),
        }
    )
    expect(page.locator("main")).to_contain_text("trace.jsonl")
    fit()
    shot("-detail")
    if CONTEXT:
        act("quick")
        expect(page.locator("dialog")).to_be_visible()
        page.locator("dialog button").click()
        act("tab", "trend")
        act("measure", "delta")
        act("group", "turn")
        act("group", "step")
        act("tab", "browser")
        act("view", "dna")
        act("part")
        assert not page.locator("img").count()
        act("tab", "files")
        expect(page.locator("main")).to_contain_text("example.ts")
        act("tab", "events")
        act("jump")
    else:
        expect(page.locator("main")).to_contain_text("Check files")
    act("clear")
    for w in (320, 460, 760, 1120):
        page.set_viewport_size({"width": w, "height": 820})
        fit()
    page.evaluate("window.update()")
    if not CONTEXT:
        expect(page.locator('[data-act="filter"][data-v="waiting"]')).to_contain_text(
            "0"
        )
    page.locator("#file").set_input_files(
        {"name": "bad.jsonl", "mimeType": "application/json", "buffer": b"invalid json"}
    )
    expect(page.locator("main")).to_contain_text("部分文件未加载")
    page.emulate_media(color_scheme="light")
    act("language")
    fit()
    page.evaluate("""() => {
      const r = {agent:'codex', sessionId:'abc', hostId:'local', title:'Plan',createdAt:Date.now(),updatedAt:Date.now(),totalTokens:24};
      window.orca.plugin.request=async(n)=> n==='folders' ? [{sessionId:'abc',name:'Moonlight',key:'F'}] :
      {spaces:[],live:[],sessions:[r],at:Date.now(),warnings:[]};
    }""")
    act("refresh")
    expect(page.locator("main")).to_contain_text("Unlinked")
    page.locator('details[data-fold="folders"] summary').click()
    act("folders")
    expect(page.locator("main")).to_contain_text("Moonlight")
    page.locator('[data-field="workspace"]').select_option(index=1)
    expect(page.locator("main")).to_contain_text("Moonlight")
    page.locator('[data-field="workspace"]').select_option(index=0)
    act("drop-folders")
    expect(page.locator("main")).not_to_contain_text("Moonlight")
    assert not errors, errors
    b.close()
    print("OK: 128 members, host events, filters, locale, transcript, 4 widths")
