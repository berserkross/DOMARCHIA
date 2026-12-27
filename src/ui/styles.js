// Kept inside the closed root. No page-level font, style or network dependency.
export const styles = `
:host{
  all:initial;direction:ltr;color-scheme:dark;
  --ink:#10171e;--panel:#141e27;--elev:#1b2933;--well:#0c131a;--edge:#31404a;
  --text:#f2f2ea;--muted:#adbcc4;--gold:#eac790;--brass:#b49b71;--mint:#94dbbe;
  --alert:#ffb291;--mono:Consolas,"SFMono-Regular",monospace;
  font:14px/1.55 "Segoe UI","Microsoft YaHei UI","Microsoft YaHei",system-ui,sans-serif;
  color:var(--text);text-align:left;letter-spacing:normal
}
*,*::before,*::after{box-sizing:border-box}
*{scrollbar-width:thin;scrollbar-color:#55626a transparent;scroll-margin:10px}
[hidden]{display:none!important}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
svg{flex:none;display:block;pointer-events:none}
.glyph{width:18px;height:18px;stroke:currentColor;stroke-width:1.65;stroke-linecap:round;stroke-linejoin:round;fill:none}
dialog,button,input,textarea,select{font:inherit;color:inherit}
button,input,textarea,select{max-width:100%;min-width:0;border:1px solid var(--edge);border-radius:8px}
button{
  display:inline-flex;align-items:center;justify-content:center;gap:8px;
  background:var(--elev);padding:8px 13px;min-height:37px;line-height:1.4;
  overflow-wrap:anywhere;cursor:pointer;font-weight:500;user-select:none;
  transition:background-color .13s,border-color .13s,color .13s,box-shadow .13s
}
button:enabled:hover{background-color:#283945;border-color:#5b707b;color:white}
button:enabled:active{box-shadow:inset 0 0 0 20px #0002}
button:disabled{opacity:.5;cursor:not-allowed}
button.icon{width:32px;min-height:32px;height:32px;flex:none;padding:0;background:none;border-color:transparent;color:var(--muted)}
:is(button,input,select,textarea,summary,pre,[tabindex]):focus-visible{outline:2px solid var(--gold);outline-offset:2px}
input,textarea,select{background:var(--well);padding:7px 10px}
input::placeholder,textarea::placeholder{color:#899ba8;opacity:1}
select,summary{cursor:pointer}
input[type=color]{width:34px;height:30px;padding:3px;cursor:pointer;border-radius:6px}
input[type=color]::-webkit-color-swatch-wrapper{padding:0}
input[type=color]::-webkit-color-swatch{border:0;border-radius:3px}
input[type=checkbox]{width:16px;height:16px;flex:none;margin:0;accent-color:var(--gold);cursor:pointer}
small{font-size:13px;color:var(--muted)}
strong{font-weight:600}
p{margin:0}
::selection{background:#795b36;color:#fff}
#box{position:fixed;z-index:2147483647;outline:2px solid #f3bd6b;box-shadow:0 0 0 3px #151b22;pointer-events:none}
#orb,#cancel{
  position:fixed;bottom:20px;right:20px;z-index:2147483647;
  background:#12202a;color:var(--gold);border-color:#a9916b;
  box-shadow:0 6px 19px #0004,0 1px 4px #0005
}
#orb{
  border-radius:50%;width:56px;height:56px;touch-action:none;cursor:grab;
  background:radial-gradient(circle at 50% 25%,#283d48,#101922 77%);
  padding:4px 0 0;font:600 19px/1 "STSong",SimSun,serif
}
#orb svg{position:absolute;inset:0;width:100%;height:100%;stroke-width:1.1}
#orb:hover,#cancel:hover{color:#fff2cf;border-color:#ffe4b3;box-shadow:0 6px 20px #0006,0 0 0 3px #efcc943d}
#orb:active{cursor:grabbing}
#orb[data-conflict]{background:#862f21;color:#fff5e7;padding:0;font:700 26px system-ui}
dialog{
  width:min(548px,95vw);max-width:calc(100vw - 16px);max-height:min(810px,94vh);
  background:var(--ink);padding:0;border-radius:18px;border:1px solid #52606a;
  overflow:hidden;box-shadow:0 30px 90px #03081180,0 5px 20px #02050b52
}
dialog[open]{display:flex;flex-direction:column}
dialog::backdrop{background:rgba(6,11,18,.54)}
header,footer,nav{display:flex;align-items:center;flex:none;gap:10px}
#masthead{
  isolation:isolate;position:relative;min-height:83px;padding:14px 20px 14px 23px;
  overflow:hidden;border-bottom:1px solid #cdb48738;
  background:radial-gradient(ellipse at 78% 160%,#b7955c29,transparent 65%),linear-gradient(105deg,#1d2b34,#14202a 68%,#18232c)
}
.crest{width:37px;height:42px;color:var(--gold);margin-right:3px}
.arcade{position:absolute;z-index:-1;right:23px;bottom:-1px;height:100%;color:#ecd0a2;opacity:.48;mask-image:linear-gradient(90deg,transparent,#000 44%,#000 78%,transparent)}
#masthead strong{font:normal 22px/1.2 Georgia,"Times New Roman",serif;color:#fae6bf;letter-spacing:.13em}
#edition{font-size:12px;line-height:20px;flex:none;color:var(--gold);border:1px solid #e7c38757;background:#262c2b;padding:0 7px;border-radius:5px}
#edition[data-kind=noagent]{background:#183136;color:var(--mint);border-color:#80bca66b}
#close{margin-left:auto;background:#10171e69}
#dual-warning{margin:18px 22px}
#console[data-conflict] > :not(header,#dual-warning){display:none!important}
#console:not([data-conflict]){height:min(574px,94vh)}
#console.editing:not([data-conflict]),#console:not([data-conflict]):has(#media:not([hidden])){height:min(686px,94vh)}
#workspace{display:grid;flex:1;min-height:0;grid-template-columns:minmax(0,1fr);grid-template-rows:minmax(0,1fr)}
#launcher,#drawer{display:flex;flex-direction:column;min-width:0;min-height:0}
#tools{display:flex;gap:10px;padding:19px 22px 9px;flex:none}
#query{
  position:relative;flex:1;min-width:0;display:flex;align-items:center;gap:9px;color:var(--muted);
  padding:0 5px 0 12px;background:var(--well);border:1px solid var(--edge);border-radius:9px
}
#query:focus-within{border-color:var(--brass);box-shadow:0 0 0 2px #e3be7f17;color:var(--gold)}
#search{flex:1;background:none;border:0;outline:0;height:40px;padding:0 38px 0 0;color:var(--text);font-size:15px}
#clear-search{position:absolute;right:5px;top:4px}
#pick{flex:none;padding-inline:16px}
#pick .glyph,nav .glyph{color:var(--gold)}
#results{padding:0 22px 19px;overflow:auto;overscroll-behavior:contain;min-height:0;flex:1 1 auto}
.section-title{display:flex;align-items:center;gap:10px;margin:12px 0 9px;font-size:13px;font-weight:600;letter-spacing:.09em;color:var(--gold)}
.section-title::before{content:"";width:5px;height:5px;border:1px solid currentColor;transform:rotate(45deg);margin-left:2px}
.section-title::after{content:"";flex:1;height:1px;background:linear-gradient(to right,#b69c7152,#b69c710c)}
#media-mode,#command-count{order:1;font-weight:400;letter-spacing:0;color:var(--muted)}
#command-count{font:13px var(--mono)}
#command-heading{margin-top:17px}
#empty{display:grid;justify-items:center;gap:8px;padding:60px 8px 10px;text-align:center}
#empty .glyph{width:33px;height:33px;margin:0 0 4px;color:var(--gold);stroke-width:1.2}
#empty strong{font-size:16px}
#media-heading[hidden]~#media{display:none}
#media-actions,.row,.row label,.rate-control{display:flex;gap:8px;align-items:center}
#media-actions,.row{flex-wrap:wrap}
#media-actions .row{flex:1 0 120px;min-width:0}
#media-actions .rate{flex:2.2 1 275px}
#media-actions .row>button{min-height:42px;flex:1}
.rate>button,#editor>button.primary,#backup button:last-child,#save-blacklist:not(:disabled){
  border-color:#f0d7a6;color:#241c12;background-color:var(--gold);font-weight:600
}
.rate>button:enabled:hover,#editor>button.primary:enabled:hover,#backup button:last-child:enabled:hover,#save-blacklist:enabled:hover{
  background:#f9ddb0;color:#18140d;border-color:#ffe6ba
}
.rate-control{gap:0;background:var(--well);border:1px solid var(--edge);border-radius:8px;justify-content:center;height:42px}
.rate-control button{background:none;color:var(--gold);border-color:transparent;width:33px;padding:0;font-size:20px;font-weight:400}
.rate-control input{width:53px;text-align:center;background:none;border:0;padding:0;font:600 16px/30px var(--mono);color:var(--text);appearance:textfield}
.rate-control input::-webkit-inner-spin-button,.rate-control input::-webkit-outer-spin-button{-webkit-appearance:none;margin:0}
.rate-control label{gap:0;color:var(--muted);margin-right:4px}
#commands{border:1px solid var(--edge);border-radius:11px;background:var(--panel)}
#commands:empty{display:none}
#commands .row{padding:4px 13px 4px 5px;gap:12px;min-height:49px}
#commands .row:not([hidden])~.row,#editor .row+.row{border-top:1px solid var(--edge)}
#commands .row>button,#editor .row>button:first-child{
  background:transparent;border-color:transparent;text-align:left;justify-content:flex-start;
  padding:8px 10px;flex:1 1 100px;min-width:0;gap:13px
}
#commands .row>button{font-size:15px;min-height:40px}
#commands .row>button:hover,#editor .row>button:first-child:hover{background:#263641;color:var(--gold)}
#commands .glyph,#editor .row .glyph{color:#b6c9d1}
#commands .row label{font-size:13px;color:var(--muted);gap:6px}
#commands input[type=number]{width:57px;height:30px;font:14px var(--mono);padding:3px 5px;color:var(--text)}
#commands .risk{padding:1px 7px;color:var(--alert);border:1px solid #e5997138;border-radius:5px;background:#482c264f;font-size:12px}
#commands .row>button:has(.caution){display:block}
#commands .caution{margin-right:9px;color:var(--alert);font:17px/1 "Segoe UI Symbol",sans-serif;white-space:pre}
#commands button:only-child::after{content:"";margin-left:auto;width:7px;height:7px;border:solid var(--muted);border-width:1px 1px 0 0;transform:rotate(45deg);opacity:0}
#commands button:only-child:is(:hover,:focus-visible)::after{opacity:1}
nav{padding:10px 15px;gap:3px;background:#131e27;border-top:1px solid var(--edge)}
nav button{flex:1;min-height:39px;background:transparent;color:#c4d0d6;border-color:transparent;padding-inline:6px}
nav button[aria-expanded=true]{color:var(--gold);border-color:#7d6b50;background:#34312c}
output{display:block;flex:none;white-space:pre-wrap;overflow-wrap:anywhere;overflow:auto;max-height:16vh;
  padding:10px 22px;color:var(--mint);background:#132c29;border-top:1px solid #2b514b}
output[data-tone=error]{color:var(--alert);background:#33241e;border-color:#684534}
output:empty{display:none}

/* Media results and per-frame state */
#media{padding:11px 0 0}
#media header{gap:7px;flex-wrap:wrap;margin:0 0 8px}
#media-scope{flex:1 0 130px;color:var(--text)}
#media header button{font-size:13px;padding:5px 9px;min-height:31px}
#media-targets,#media-paths{overflow:auto;overscroll-behavior:contain;max-height:27vh}
#media-targets{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,186px),1fr));gap:8px}
fieldset{margin:0;min-width:0;border:1px solid var(--edge);padding:10px 13px 13px;border-radius:10px}
legend{font-weight:600;color:var(--gold);padding:0 6px}
#media fieldset{padding:4px 7px 6px;font-size:13px}
#media label,.site-warning label{display:flex;align-items:center;gap:8px;padding:6px;cursor:pointer;border-radius:5px}
#media label:has(:checked){color:var(--mint);background:#213839}
#media label:hover{background:var(--elev)}
#media .hint{display:block;color:var(--alert);padding:2px 6px}
#media-paths{margin-top:8px;max-height:13vh;color:var(--muted);font-size:13px}
#media-paths div{padding:3px 8px;border-left:2px solid #4e806e}
#media-paths div:not([data-state=ack]){border-color:#af7645;color:var(--alert)}

/* The editor scrolls independently of the commands. */
#console.editing:not([data-conflict]){width:min(1016px,96vw)}
.editing #workspace{grid-template-columns:minmax(0,1.1fr) minmax(0,1fr)}
#drawer{border-left:1px solid var(--edge);background:var(--panel)}
#drawer header{padding:15px 19px 12px;justify-content:space-between;border-bottom:1px solid var(--edge)}
#view-title{font-size:16px;letter-spacing:.07em}
#editor{padding:16px 20px 22px;overflow:auto;overscroll-behavior:contain;min-height:0}
#editor>small,#editor fieldset small{display:block;line-height:1.6;margin:8px 0}
#editor fieldset{margin-top:20px;background:var(--ink)}
#editor :is(input:not([type=checkbox]),textarea,select){display:block;width:100%;margin-top:6px}
#editor :is(label,fieldset>select){display:block;color:#c6d1d7;margin-bottom:12px}
#editor :is(input,textarea,select){color:var(--text)}
#editor>button+button{margin-left:8px}
#editor label>small{display:block;margin-top:3px}
#editor .row{gap:6px;padding:6px 0}
#editor .row:first-of-type{margin-top:13px;border-top:1px solid var(--edge)}
#editor .row button:last-child{font-size:13px;min-height:32px;padding:5px 11px}
#editor .row[data-enabled=false]>button:first-child{color:var(--muted);text-decoration:line-through}
#editor .row button.remove{color:var(--alert)}
#editor input[type=color]{padding:5px;max-width:130px;height:40px}
#editor input[type=file]{padding:6px;font-size:13px}
#editor input::file-selector-button{border:0;border-radius:4px;padding:6px 10px;margin-right:10px;background:#293b47;color:var(--text);cursor:pointer}
#editor #backup>label{margin-top:12px}
#editor textarea{min-height:90px;line-height:1.6;resize:vertical}
#editor .code,#editor #backup-json{font:14px/1.55 var(--mono);tab-size:2}
#editor .code{min-height:min(220px,35vh)}
#scope-feedback:not(:empty){margin-top:10px;color:var(--mint)}
#scope-feedback[data-state=error]{color:var(--alert)}

/* Reviews and confirmations */
textarea,pre,code{font-family:var(--mono)}
textarea,pre{display:block;width:100%;white-space:pre-wrap;overflow-wrap:anywhere}
pre{font-size:14px;line-height:1.6;overflow:auto;overscroll-behavior:contain;user-select:text;tab-size:2;
  background:var(--well);border:1px solid var(--edge);border-radius:8px;padding:12px;color:var(--text)}
#restore-preview,#confirm{width:min(558px,95vw);overflow-wrap:anywhere}
#restore-preview header,#confirm header{padding:17px 22px;background:var(--panel);border-bottom:1px solid var(--edge);font-size:17px}
#restore-preview header small{margin-left:auto}
#restore-preview article{padding:16px 22px;overflow:auto;overscroll-behavior:contain}
#restore-notice,#dual-warning,.edit-conflict,.site-warning{padding:12px 14px;border-radius:9px;border:1px solid #74513b;
  background:#32251f;color:#f5d4ba;line-height:1.65;overflow-wrap:anywhere}
#restore-notice strong,#dual-warning,.site-warning strong,.edit-conflict strong{display:block;color:#ffbd8c}
#restore-notice[data-same]{color:var(--mint);background:#14332e;border-color:#305a4d}
.site-warning,.edit-conflict{margin:12px 0}
#editor .site-warning label,.site-warning label{display:flex;margin:8px 0 0;padding:6px 0;color:#ffe2b5;font-weight:600}
.site-warning input{margin:0}
.edit-conflict pre{margin:8px 0 0;max-height:24vh}
.edit-conflict button{margin-top:9px}
.edit-conflict small{display:block;margin-top:8px;color:var(--alert)}
summary{font-weight:600;cursor:pointer;color:var(--gold);padding-block:4px}
#restore-preview details,#restore-preview p{margin:11px 0}
#restore-preview details div{padding:7px 0;border-bottom:1px solid var(--edge)}
#restore-preview details small{display:block}
#restore-preview :is(code,bdi){unicode-bidi:isolate;word-break:break-word}
#restore-preview code{font-size:13px;color:var(--muted)}
#restore-preview details :is(strong,span){color:var(--alert)}
footer{border-top:1px solid var(--edge);padding:14px 22px;flex-wrap:wrap;gap:8px}
#restore-cancel,#deny{margin-right:auto}
#confirm header{color:var(--alert);background:#31231e;border-color:#774c37}
#confirm .glyph{width:21px;height:21px}
#confirm-world{font:14px/1.5 var(--mono);margin-left:auto}
#confirm p{flex:none;margin:16px 22px 8px;line-height:1.55}
#confirm-name{margin:0 22px 16px;max-height:4.6em;overflow:auto;color:var(--gold);font-weight:600}
#confirm pre{max-height:40vh;margin:0 22px 18px;width:auto}
#allow,#restore-apply{background:#963c28;color:white;border-color:#c15d45}
#allow:hover,#restore-apply:enabled:hover{background:#ad432d;border-color:#e47e53}

/* Allow a narrow desktop window or large browser zoom without hiding controls. */
@media(max-width:920px){
  #console.editing:not([data-conflict]){width:min(548px,95vw)}
  .editing #workspace{grid-template-columns:minmax(0,1fr);grid-template-rows:minmax(0,1fr) auto}
  .editing #drawer{grid-row:1;border-left:0}
  .editing #tools,.editing #results{display:none}
}
@media(max-height:610px){
  #masthead{min-height:54px;padding-block:8px}
  #masthead .crest{height:32px}
  #tools{padding-block:11px 4px}
  nav{padding-block:6px}
  #editor .code{min-height:105px}
}
@media(max-width:520px){
  #masthead{padding:10px 12px;min-height:64px;gap:7px}
  #masthead strong{font-size:17px;letter-spacing:.08em}
  .crest{width:26px;margin:0}
  .arcade{opacity:.2}
  #tools,#results,#editor,footer{padding-inline:12px}
  #pick,nav button{gap:5px;padding-inline:7px}
  #media-actions .row{flex-basis:100%}
  .section-title{letter-spacing:0}
  #media-mode{font-size:12px;max-width:60%}
  #commands .row{gap:6px}
}
@media(prefers-reduced-motion:reduce){button{transition:none}}
@media(forced-colors:active){
  button,.rate-control,#query,#orb,dialog{border:1px solid ButtonText}
  :focus-visible,#query:focus-within{outline:2px solid Highlight}
  nav button[aria-expanded=true]{border:2px solid Highlight}
  .arcade{display:none}
}
`;
