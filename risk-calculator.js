/* risk-calculator.js — self-built, dependency-free Web Component (predictepilepsy design system).
 *
 * Reads a canonical score JSON (schema/score_schema.json) and renders a full calculator in the
 * house style: brand-azure, editorial, full-width. One file renders EVERY calculator by swapping
 * the src JSON — swap the data, get a new calculator. No Chart.js, no plugin, no build step.
 *
 *   <script src="risk-calculator.js"></script>
 *   <risk-calculator src="cave.curve.json"></risk-calculator>
 *   <risk-calculator nav src="rise.score.json"></risk-calculator>
 *   <risk-calculator><script type="application/json">{…canonical…}</script></risk-calculator>
 *
 * Handles both kinds:
 *   kind="curve"  predictor inputs (or a stratum selector) -> cumulative + COSY curves, a hover
 *                 read-out, and the driving-orientation seizure-free interval (first month COSY
 *                 falls below the 20% / 2% orientation cut-offs).
 *   kind="score"  predictor inputs (or a score selector) -> score, risk at the model horizon,
 *                 and a risk-by-group bar chart.
 *
 * Attributes: `nav` shows the back + New/Classic top strip; `back-href` sets the back link.
 * Renders in a shadow root so page CSS can't leak in. Fixed axes (cumulative 0-100%, COSY
 * 0-COSY_AXIS%) keep every score visually comparable.
 */
(function () {
  "use strict";

  const COSY_AXIS = 40;   // fixed COSY y-axis %, override per model with model.cosy_axis_max
  const H = 12;           // COSY horizon months, override with model.horizon_months
  const COSY_INFO = "COSY is the chance of occurrence of a seizure in the next year — the probability of a seizure within the next 12 months, given the patient has been seizure-free this long. The month shown is when COSY first falls below the marked value. The 20% and 2% marks are cut-offs used in some jurisdictions as orientation for whether a person who has had a seizure may drive; they are not universally established — local laws and guidelines apply. At long seizure-free intervals COSY rests on few remaining patients and is often unstable — weigh it against the absolute numbers and the cumulative-incidence curve.";

  const DISCLAIMER_BODY = "Most of the models featured on this website were not developed by us. For detailed information about each model or calculator, please refer to the links to the original publications. This website provides an overview of selected prognostic models for epilepsy for demonstration purposes only. If you believe a model should be removed, please contact us, and we will address your request promptly. We do not guarantee the accuracy, reliability, or scientific integrity of these calculators. The implementations may contain errors and could produce unreliable results. These prognostic tools are based on scientific research and are intended for demonstration purposes only. The clinical usefulness and robustness of most of these models have not been adequately tested, and they should not be used to guide medical decisions. All liability is excluded.";
  const DISCLAIMER_INNER = `<div class="dhead"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l7 3v5c0 4.35-2.97 8.02-7 9-4.03-.98-7-4.65-7-9V6z"/><path d="M12 8.5v4"/><circle cx="12" cy="16" r=".7" fill="currentColor" stroke="none"/></svg><b>Disclaimer</b></div><p>${DISCLAIMER_BODY}</p><p class="copyr">&copy; 2025, SeLECT consortium &middot; <a href="mailto:select@usz.ch">select@usz.ch</a></p>`;

  // The score badge: gradient tile + abbreviation + risk-curve wave (matches the home cards).
  const MARK_CURVE = '<svg class="crv" viewBox="0 0 96 34" preserveAspectRatio="none"><path d="M0 30 C22 30 30 16 48 12 66 8 74 4 96 3 V34 H0 Z" fill="#fff" opacity=".14"/><path d="M0 30 C22 30 30 16 48 12 66 8 74 4 96 3" fill="none" stroke="#fff" stroke-width="2.4"/></svg>';
  function deriveAbbrev(t) {
    if (!t) return "?";
    // Candidate tokens from the WHOLE title (parens kept, so "(WAMS)"/"(PGREM)" count),
    // plus the all-caps prefix of a hyphenated token ("CAVE-Score" -> "CAVE").
    const words = String(t).replace(/[()]/g, " ").split(/\s+/).filter(Boolean);
    const isAcr = (w) => w.length >= 2 && w.length <= 8 && /^[A-Z0-9][A-Z0-9²³·\-]*$/.test(w) && !/[a-z]/.test(w);
    for (const w of words) {
      if (isAcr(w)) return w;
      if (w.includes("-") && isAcr(w.split("-")[0])) return w.split("-")[0];  // CAVE-Score, LANE-Score…
    }
    const s = String(t).replace(/\s*[—:–(].*$/, "").trim();       // else first word before the subtitle
    return (s.split(/\s+/)[0] || "?").slice(0, 8);
  }
  const abbrevFont = (a) => { const L = String(a).length; return L <= 2 ? 18 : L <= 3 ? 16 : L <= 4 ? 14.5 : L <= 5 ? 12.5 : L <= 6 ? 11 : 9.5; };

  const CSS = `
    :host{
      --azure:#1f83e6;--azure-deep:#135ba8;--azure-wash:#eef6fe;--azure-line:#cfe4fb;
      --ink:#0e1c2b;--muted:#5c6b7a;--faint:#8a97a4;--line:#e6ecf2;--line-soft:#eef2f6;
      --page:#f6f9fc;--paper:#fff;--amber:#e0912b;--amber-deep:#b26a06;--red:#b02020;--green:#0f9d6b;
      --pres-green:#004834;--pres-green2:#33844c;--pres-wash:#eaf3ec;--pres-border:#d6deda;
      --serif:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;
      --sans:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;
      display:block;width:100%;max-width:100%;color:var(--ink);font-family:var(--sans);line-height:1.55;font-size:15px;-webkit-font-smoothing:antialiased;
      color-scheme:light}
    *{box-sizing:border-box;min-width:0}
    :host,.sheet,.wrap,.grid,.panel,.rail{max-width:100%;overflow-wrap:anywhere}
    svg,img,table,canvas{max-width:100%}
    .sheet{background:var(--paper);min-height:100%;display:flex;flex-direction:column}
    .banner{background:var(--azure-deep);color:#fff;padding:12px 34px}
    .banner .bwrap{display:flex;align-items:baseline;gap:16px;flex-wrap:wrap}
    .banner .btitle{font-family:var(--serif);font-size:20px;font-weight:700;letter-spacing:-.01em}
    .banner .bdot{opacity:.68;font-weight:400}
    .banner .btag{font-size:13px;color:#cfe4fb;letter-spacing:.02em}
    .topstrip{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:11px 34px;border-bottom:1px solid var(--line);background:#fbfcfe}
    .backbtn{border:0;background:transparent;color:var(--muted);font-size:13px;font-weight:550;cursor:pointer;font-family:inherit}
    .backbtn:hover{color:var(--azure-deep)}
    .viewtabs{display:flex;background:#eef2f6;border:1px solid var(--line);border-radius:9px;padding:3px;gap:2px}
    .viewtabs button{border:0;background:transparent;color:var(--muted);font-family:inherit;font-size:12px;font-weight:600;padding:5px 12px;border-radius:7px;cursor:pointer}
    .viewtabs button.on{background:#fff;color:var(--azure-deep);box-shadow:0 1px 2px rgba(14,28,43,.12)}
    .top{display:flex;align-items:flex-start;justify-content:space-between;gap:20px;padding:22px 34px 20px;border-bottom:1px solid var(--line)}
    .brandrow{display:flex;gap:14px;align-items:flex-start}
    .mark{position:relative;width:46px;height:46px;border-radius:13px;background:linear-gradient(150deg,#2472c8,#0e4a8a);box-shadow:0 6px 16px rgba(14,74,138,.26);display:flex;align-items:center;justify-content:center;flex-shrink:0;overflow:hidden}
    .mark .ab{position:relative;z-index:1;color:#fff;font-family:var(--serif);font-weight:800;line-height:1;text-align:center;letter-spacing:-.02em;padding:0 3px}
    .mark .crv{position:absolute;left:0;right:0;bottom:0;height:15px}
    .eyebrow{font-size:11px;font-weight:600;letter-spacing:.11em;text-transform:uppercase;color:var(--azure-deep);margin:0 0 3px}
    h1{font-family:var(--serif);font-size:30px;font-weight:600;letter-spacing:-.01em;margin:0;line-height:1.06;text-wrap:balance}
    .sub{margin:5px 0 0;color:var(--muted);font-size:15px}
    .cite{margin:9px 0 0;color:var(--muted);font-size:13px;line-height:1.5}
    .cite a,.foot a,.mbody a{color:var(--azure-deep);text-decoration:none;border-bottom:1px solid var(--azure-line)}
    .cite a:hover,.foot a:hover,.mbody a:hover{border-color:var(--azure)}
    .actions{display:flex;gap:8px;flex-shrink:0}
    .iconbtn{width:40px;height:40px;border-radius:11px;border:1px solid var(--line);background:#fff;color:var(--muted);cursor:pointer;display:flex;align-items:center;justify-content:center;text-decoration:none}
    .iconbtn:hover{color:var(--azure-deep);border-color:var(--azure);background:var(--azure-wash)}
    .iconbtn svg{width:19px;height:19px}
    .paperbtn{width:auto;gap:7px;padding:0 14px;font-family:var(--sans);font-size:13.5px;font-weight:600;color:var(--azure-deep);border-color:var(--azure-line)}
    .paperbtn svg{width:17px;height:17px}
    .grid{display:grid;grid-template-columns:344px 1fr;gap:0;flex:1}
    @media(max-width:820px){.grid{grid-template-columns:1fr}.rail{border-right:0;border-bottom:1px solid var(--line)}}
    .rail{padding:26px 30px;border-right:1px solid var(--line)}
    .panel{padding:24px 34px 26px;min-width:0}
    .field{margin-bottom:18px}
    .flabel{display:flex;align-items:center;gap:7px;font-size:14px;font-weight:600;color:var(--ink);margin-bottom:8px}
    .flabel .code{display:inline-flex;width:19px;height:19px;border-radius:6px;background:var(--azure-wash);color:var(--azure-deep);font-size:11px;font-weight:700;align-items:center;justify-content:center;font-family:var(--serif)}
    .info-dot{width:16px;height:16px;border-radius:50%;border:1px solid var(--line);color:var(--faint);font-size:10px;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;flex-shrink:0;background:#fff;font-family:var(--serif);font-style:italic;padding:0;text-transform:none}
    .info-dot:hover,.info-dot:focus-visible{color:var(--azure-deep);border-color:var(--azure);background:var(--azure-wash);outline:none}
    .seg{display:flex;background:#f3f6fa;border:1px solid var(--line);border-radius:11px;padding:3px;gap:3px}
    .seg button{flex:1;min-width:0;border:0;background:transparent;color:var(--muted);font-family:var(--sans);font-size:14px;font-weight:550;padding:8px 6px;border-radius:8px;cursor:pointer;white-space:nowrap}
    .seg[data-pi] button{white-space:normal;overflow-wrap:break-word;line-height:1.3;hyphens:auto;font-size:13px;padding:9px 5px}
    .cffinfo{font-size:14px;line-height:1.65;color:#33424f;overflow-x:auto}
    .cffinfo *{max-width:100%}
    .cffinfo h1,.cffinfo h2,.cffinfo h3,.cffinfo h4{font-size:14px;font-weight:600;color:var(--ink);margin:14px 0 6px;font-family:var(--sans)}
    .cffinfo table{border-collapse:collapse;width:100%;margin:8px 0;font-size:12.5px}
    .cffinfo th,.cffinfo td{border:1px solid var(--line);padding:5px 8px;text-align:left}
    .cffinfo a{color:var(--azure-deep);text-decoration:none;border-bottom:1px solid var(--azure-line)}
    .cffinfo img{height:auto}
    .chipwrap{display:flex;flex-wrap:wrap;gap:7px}
    .chip{border:1.5px solid var(--line);background:#fff;color:var(--muted);border-radius:999px;padding:7px 13px;font-family:var(--sans);font-size:13px;font-weight:550;cursor:pointer;transition:border-color .14s,background .14s,color .14s;line-height:1.15}
    .chip:hover{border-color:var(--azure-line);color:var(--ink)}
    .chip.on{background:var(--azure-wash);border-color:var(--azure);color:var(--azure-deep);font-weight:650;box-shadow:0 1px 3px rgba(14,28,43,.08)}
    .mkhdr{font-size:12px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:var(--muted);margin:14px 0 8px;padding-bottom:5px;border-bottom:1px solid var(--line)}
    .mkhdr:first-child{margin-top:0}
    .seg.stack{flex-direction:column;gap:4px}
    .seg.stack button{flex:0 0 auto;width:100%;text-align:left;white-space:normal;overflow-wrap:break-word;line-height:1.3;padding:10px 12px;font-size:13.5px}
    .seg.modeseg{max-width:none;width:auto;flex:0 0 auto}
    .seg.modeseg button{flex:0 0 auto;white-space:nowrap;padding:8px 15px}
    .belowinfo{border-top:1px solid var(--line);padding:0 34px}
    .belowinfo details{padding:16px 0}
    .belowinfo summary{font-family:var(--serif);font-size:16px;color:var(--ink);cursor:pointer;list-style:none;display:flex;align-items:center;gap:9px;font-weight:600}
    .belowinfo summary::-webkit-details-marker{display:none}
    .belowinfo summary::before{content:"▸";color:var(--muted);font-size:12px}
    .belowinfo details[open] summary::before{content:"▾"}
    .belowinfo .cffinfo{margin-top:14px}
    .reccard{border:1.5px solid var(--line);border-radius:14px;padding:18px 20px;font-size:17px;font-weight:600;font-family:var(--serif);line-height:1.3;background:#fff}
    .recrules{margin-top:16px;display:flex;flex-direction:column;gap:2px}
    .recrule{display:flex;gap:14px;padding:10px 12px;border-radius:9px;font-size:13px;color:var(--muted)}
    .recrule.on{background:var(--azure-wash);color:var(--ink)}
    .recrule .rk{flex:0 0 96px;font-weight:600;font-variant-numeric:tabular-nums}
    .scoreviz{display:grid;grid-template-columns:246px 1fr;gap:20px;align-items:start}
    @media(max-width:760px){.scoreviz{grid-template-columns:1fr}}
    @media(max-width:560px){
      .topstrip{padding:10px 16px}.top{padding:16px 16px 14px;gap:12px}.panel{padding:18px 16px 20px}.rail{padding:20px 16px}.foot{padding:16px 16px 22px}
      .top h1{font-size:23px}.brandrow{gap:11px}
      .fviz{gap:18px}#fdonuts{gap:10px}
      .msbox{min-width:0!important;flex-basis:100%!important}
    }
    .vizcard{background:#fff;border:1px solid var(--line);border-radius:14px;padding:15px 16px 16px}
    .vizcard.grow{min-width:0}
    .vizh{font-size:12px;font-weight:600;letter-spacing:.05em;text-transform:uppercase;color:var(--muted);margin-bottom:10px}
    .dleg{display:flex;flex-wrap:wrap;gap:5px 14px;font-size:12px;color:var(--muted);margin-top:8px}
    .dleg span{display:inline-flex;align-items:center;gap:6px}
    .dleg i{width:11px;height:11px;border-radius:3px;flex-shrink:0}
    .vizcard svg{display:block;max-width:100%;height:auto;margin:0 auto}
    .lookbig{display:flex;align-items:baseline;gap:14px;margin:8px 0 2px}
    .lookbig .lkpct{font-family:var(--serif);font-size:56px;line-height:1;color:var(--amber-deep);font-variant-numeric:tabular-nums}
    .lookbig .lkci{font-size:14px;color:var(--muted);font-variant-numeric:tabular-nums}
    .lksub{font-size:13.5px;line-height:1.6;color:var(--muted);max-width:520px;margin:8px 0 0}
    .seg button:hover{color:var(--ink)}
    .seg button.on{background:#fff;color:var(--azure-deep);box-shadow:0 1px 3px rgba(14,28,43,.12);font-weight:650}
    select{width:100%;padding:9px 11px;border:1px solid var(--line);border-radius:10px;font-size:13.5px;background:#fff;color:var(--ink);font-family:inherit}
    input[type=number]{width:100%;padding:9px 11px;border:1px solid var(--line);border-radius:10px;font-size:13.5px;background:#fff;color:var(--ink);font-family:inherit}
    input[type=number]:focus{outline:none;border-color:var(--azure);box-shadow:0 0 0 3px var(--azure-wash)}
    .pill{font-variant-numeric:tabular-nums;color:var(--azure-deep);background:var(--azure-wash);padding:2px 9px;border-radius:7px;font-weight:650;font-size:12px}
    input[type=range]{-webkit-appearance:none;appearance:none;width:100%;height:4px;border-radius:3px;background:linear-gradient(90deg,var(--azure) var(--fill,20%),var(--line) var(--fill,20%));cursor:pointer;margin:9px 0 2px}
    input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;width:18px;height:18px;border-radius:50%;background:#fff;border:2px solid var(--azure);box-shadow:0 1px 4px rgba(14,28,43,.2)}
    input[type=range]::-moz-range-thumb{width:18px;height:18px;border-radius:50%;background:#fff;border:2px solid var(--azure)}
    @media (pointer:coarse){input[type=range]{height:6px;margin:14px 0 8px}input[type=range]::-webkit-slider-thumb{width:28px;height:28px}input[type=range]::-moz-range-thumb{width:28px;height:28px}}
    /* wrap + a floor width: without them the global min-width:0 lets metrics shrink below their
       content, and a 4-metric row in the narrow rail breaks "16%" across three lines. */
    .scorewrap{display:flex;flex-wrap:wrap;gap:16px 20px;align-items:flex-end;margin:22px 0 20px;padding-top:20px;border-top:1px solid var(--line)}
    .metric{flex:1 1 104px;min-width:104px}
    .metric .k{font-size:12px;font-weight:600;letter-spacing:.05em;text-transform:uppercase;color:var(--muted);margin-bottom:5px;overflow-wrap:break-word;hyphens:none}
    .metric .v{font-family:var(--serif);font-size:44px;line-height:.92;font-variant-numeric:tabular-nums;color:var(--ink)}
    .metric.sm .v{font-size:40px;font-weight:600}
    .metric .cisub{font-size:12.5px;color:var(--muted);margin-top:4px;font-weight:600;font-variant-numeric:tabular-nums}
    .band{display:inline-flex;align-items:center;gap:6px;font-size:11.5px;font-weight:600;margin-top:7px}
    .band .d{width:8px;height:8px;border-radius:50%}
    .verdict{display:flex;flex-direction:column}
    .vhead{font-size:12px;font-weight:600;letter-spacing:.05em;text-transform:uppercase;color:var(--muted);margin-bottom:8px;display:flex;align-items:center;gap:6px}
    .vrow{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:9px 0;border-bottom:1px solid var(--line-soft)}
    .vrow:last-child{border-bottom:0}
    .vrow .lab{display:flex;align-items:center;gap:9px;font-size:14px;color:var(--ink)}
    .vrow .lab i{width:9px;height:9px;border-radius:2px;display:inline-block;flex-shrink:0}
    .vrow .lab .lt{display:flex;flex-direction:column;gap:1px}
    .vrow .lab .lt b{font-weight:600}
    .vrow .lab .t{color:var(--muted);font-size:10.5px;line-height:1.2}
    .vrow .val{font-size:16px;font-weight:650;font-variant-numeric:tabular-nums;text-align:right;white-space:nowrap}
    .vnote{margin-top:10px;font-size:10.5px;line-height:1.5;color:var(--faint)}
    .panelhead{display:flex;align-items:center;justify-content:space-between;gap:14px;margin-bottom:12px;flex-wrap:wrap}
    .legend{display:flex;gap:15px;font-size:13px;color:var(--muted)}
    .legend span{display:inline-flex;align-items:center;gap:6px}
    .legend .ln{width:16px;height:0;border-top:2.5px solid var(--azure)}
    .legend .ln.amb{border-top-color:var(--amber)}
    .plotwrap{position:relative;width:100%}
    svg.plot{width:100%;height:auto;display:block}
    .tip{position:absolute;pointer-events:none;background:var(--ink);color:#fff;border-radius:11px;padding:9px 12px;font-size:12px;line-height:1.5;box-shadow:0 8px 24px rgba(14,28,43,.28);min-width:132px;transform:translate(-50%,-116%);opacity:0;transition:opacity .1s;z-index:6;white-space:nowrap}
    .tip.show{opacity:1}
    .tip .d{font-weight:650;font-size:12px;margin-bottom:4px;color:var(--azure-line)}
    .tip .r{display:flex;justify-content:space-between;gap:14px;font-variant-numeric:tabular-nums}
    .tip .z{margin-top:5px;font-size:10.5px;font-weight:600;display:inline-block;padding:2px 7px;border-radius:6px}
    .hint{color:var(--faint);font-size:12.5px;margin:10px 2px 0;text-align:center}
    .foot{padding:18px 34px 26px;border-top:1px solid var(--line);color:var(--muted);font-size:12.5px;line-height:1.65}
    .foot .disclaimer{margin-top:16px;padding:16px 20px 16px 18px;background:var(--azure-wash);border:1px solid var(--azure-line);border-left:3px solid var(--azure-deep);border-radius:14px}
    .foot .disclaimer .dhead{display:flex;align-items:center;gap:8px;margin-bottom:9px}
    .foot .disclaimer .dhead svg{width:19px;height:19px;color:var(--azure-deep);flex:0 0 auto}
    .foot .disclaimer .dhead b{color:var(--azure-deep);font-size:15px;font-family:var(--serif);font-weight:700;letter-spacing:.01em}
    .foot .disclaimer p{margin:0 0 7px;max-width:none}
    .foot .disclaimer .copyr{color:var(--faint);margin-top:10px;padding-top:9px;border-top:1px solid var(--azure-line)}
    .foot .disclaimer a{color:var(--azure-deep);text-decoration:none;font-weight:600}
    .classicview{flex:1;display:flex;align-items:center;justify-content:center;text-align:center;padding:70px 30px;color:var(--muted)}
    .classicview .h{font-family:var(--serif);font-size:19px;color:var(--ink);margin-bottom:8px}
    .pop{position:fixed;z-index:60;max-width:272px;background:var(--ink);color:#fff;font-size:12px;line-height:1.5;padding:10px 13px;border-radius:11px;box-shadow:0 12px 30px rgba(14,28,43,.32);opacity:0;pointer-events:none;transform:translateY(-100%);transition:opacity .1s}
    .pop.show{opacity:1}
    .pop::after{content:"";position:absolute;left:var(--arrow,50%);bottom:-5px;transform:translateX(-50%);border:5px solid transparent;border-top-color:var(--ink);border-bottom:0}
    .pop.below{transform:translateY(0)}
    .pop.below::after{bottom:auto;top:-5px;border-top:0;border-bottom:5px solid var(--ink)}
    .modal{position:fixed;inset:0;background:rgba(14,28,43,.44);display:none;align-items:center;justify-content:center;padding:22px;z-index:40}
    .modal.open{display:flex}
    .mcard{background:#fff;border-radius:18px;max-width:540px;width:100%;max-height:88vh;overflow:auto;padding:28px 30px;box-shadow:0 24px 70px rgba(14,28,43,.34);position:relative}
    .mcard h2{font-family:var(--serif);font-size:21px;font-weight:600;margin:0 0 4px}
    .mcard .msub{color:var(--muted);font-size:13px;margin:0 0 18px}
    .mclose{position:absolute;top:14px;right:16px;border:0;background:transparent;font-size:24px;line-height:1;color:var(--muted);cursor:pointer}
    .mbody h3{font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:var(--azure-deep);margin:16px 0 6px}
    .mbody p{margin:0 0 9px;font-size:13.5px;line-height:1.6;color:#33424f}
    .disc{background:var(--azure-wash);border-radius:12px;padding:12px 14px;font-size:12px;color:#3a4b59;margin-top:16px}
    .warn{background:#fef3c7;color:#8a5a06;border:1px solid #fde9b0;border-radius:10px;padding:9px 12px;font-size:12px;margin:12px 0}
    .review{background:#fdecec;color:#9a1c1c;border-color:#f6cccc}
    @media(prefers-reduced-motion:reduce){*{transition:none!important}}
  `;

  const GEO = { W: 1000, H: 320, pL: 66, pR: 24, pT: 16, pB: 38 };
  // taller, less-downscaled geometry + bigger fonts on phones so the plot stays readable
  const GEO_MOBILE = { W: 620, H: 480, pL: 52, pR: 14, pT: 18, pB: 56 };
  const isPhone = () => (typeof window !== "undefined" && window.matchMedia) ? window.matchMedia("(max-width:560px)").matches : false;
  const plotGeo = () => isPhone() ? GEO_MOBILE : GEO;

  class RiskCalculator extends HTMLElement {
    connectedCallback() {
      // Force the whole page to light rendering (disables Chrome auto-dark-mode inversion,
      // which breaks the calculator's contrast on phones set to dark mode).
      try { document.documentElement.style.colorScheme = "light"; } catch (e) {}
      this.attachShadow({ mode: "open" });
      this._mode = "cum"; this._month = 12;
      this._load().then((d) => { this.data = d; this._build(); })
        .catch((e) => { this.shadowRoot.innerHTML = `<pre style="color:#b91c1c">risk-calculator: ${e}</pre>`; });
    }

    async _load() {
      const inline = this.querySelector('script[type="application/json"]');
      if (inline) return JSON.parse(inline.textContent);
      const src = this.getAttribute("src");
      if (!src) throw new Error("no src attribute and no inline JSON");
      const r = await fetch(src);
      if (!r.ok) throw new Error("fetch " + src + " -> " + r.status);
      return r.json();
    }

    _build() {
      const d = this.data, m = d.meta || {};
      const hasNav = this.hasAttribute("nav");
      const noClassic = this.hasAttribute("no-classic");   // New-Design-only calculators (no CFF form): hide the Classic tab
      const back = this.getAttribute("back-href") || "";
      const root = document.createElement("div");
      root.innerHTML = `<style>${CSS}</style>
        <div class="sheet">
          ${hasNav ? `<div class="topstrip">
            <button class="backbtn" id="back">&#8249;&nbsp;All calculators</button>
            ${noClassic ? `` : `<div class="viewtabs" id="viewtabs"><button class="on" data-view="new">New design</button><button data-view="classic">Classic (CFF)</button></div>`}
          </div>` : ``}
          <header class="top">
            <div class="brandrow">
              ${(() => { const ab = m.abbrev || deriveAbbrev(m.title || d.id); return `<div class="mark" aria-hidden="true"><span class="ab" style="font-size:${abbrevFont(ab)}px">${esc(ab)}</span>${MARK_CURVE}</div>`; })()}
              <div>
                <h1>${esc(m.title || d.id)}</h1>
                ${m.outcome ? `<p class="sub">${esc(m.outcome)}</p>` : ``}
                <p class="cite">${citation(m)}</p>
              </div>
            </div>
            <div class="actions">
              <button class="iconbtn" id="btn-info" title="Background &amp; source" aria-label="Information"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="9"/><path d="M12 11v5" stroke-linecap="round"/><circle cx="12" cy="7.6" r="1.1" fill="currentColor" stroke="none"/></svg></button>
              ${m.doi ? `<a class="iconbtn paperbtn" href="https://doi.org/${esc(m.doi)}" target="_blank" rel="noopener" title="Read the original paper" aria-label="Read the original paper"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M9 13h6"/><path d="M9 17h6"/></svg><span>Paper</span></a>` : ``}
            </div>
          </header>
          <div class="grid" id="grid"><aside class="rail" id="rail"></aside><section class="panel" id="panel"></section></div>
          <div class="classicview" id="classicview" style="display:none"><div><div class="h">Classic view (Calculated Fields Form)</div><p style="font-size:13px;max-width:440px">In production this tab embeds the existing CFF calculator so users can compare designs. Wired up per page during migration.</p></div></div>
          <section class="belowinfo" id="belowinfo"></section>
          <footer class="foot" id="foot"></footer>
        </div>
        <div class="pop" id="pop" role="tooltip"></div>
        <div class="modal" id="modal"><div class="mcard"><button class="mclose" id="mclose" aria-label="Close">&times;</button><div id="mcontent"></div></div></div>`;
      this.shadowRoot.innerHTML = "";
      this.shadowRoot.appendChild(root);
      this._rail = root.querySelector("#rail");
      this._panel = root.querySelector("#panel");
      root.querySelector("#foot").innerHTML = this._footHTML();
      const bi = root.querySelector("#belowinfo");
      bi.innerHTML = this._belowHTML();
      if (bi.innerHTML) bi.dataset.has = "1"; else bi.style.display = "none";
      this._bindChrome(root, back);
      const dispatch = () => { d.kind === "curve" ? this._renderCurve() : d.kind === "cox" ? this._renderCox() : d.kind === "formula" ? this._renderFormula() : d.kind === "lookup" ? this._renderLookup() : d.kind === "markers" ? this._renderMarkers() : d.kind === "multiscore" ? this._renderMultiScore() : this._renderScore(); };
      dispatch();
      this.render = dispatch;
      // re-render the plot when crossing the phone/desktop breakpoint (e.g. rotating the device)
      if ((d.kind === "curve" || d.kind === "cox") && !this._rzBound) {
        this._rzBound = true; this._wasPhone = isPhone();
        window.addEventListener("resize", () => {
          clearTimeout(this._rzT);
          this._rzT = setTimeout(() => { const p = isPhone(); if (p !== this._wasPhone) { this._wasPhone = p; this.render(); } }, 180);
        });
      }
    }

    /* ---------------- CURVE ---------------- */
    _renderCurve() {
      const d = this.data, m = d.model, th = d.thresholds || { group1: 20, group2: 2 };
      const preds = d.predictors || [];
      const strata = m.strata || {};
      // resolve the active stratum key
      let key;
      if (preds.length) {
        this._score = this._score != null ? this._score : preds.reduce((a, p) => a + Number((p.options || [{}])[0].points || 0), 0);
        key = resolveStratum(strata, this._score) || Object.keys(strata)[0];
      } else {
        key = this._stratKey || Object.keys(strata)[0]; this._stratKey = key;
      }
      const s = strata[key] || {};
      const isMort = m.curve_metric === "mortality";   // mortality curves: relabel + drop the driving panel
      if (s.no_cosy || isMort) this._mode = "cum";  // this subgroup has cumulative risk only
      if (s.no_cum) this._mode = "cosy";           // this subgroup reports COSY only (no cumulative curve)
      const ax = { cum: m.month_max_cum || 72, cosy: m.month_max_cosy || 60 };
      const cosyMax = m.cosy_axis_max || COSY_AXIS;
      this._cur = { s, th, ax, cosyMax };

      // rail
      let rail = "";
      if (preds.length) {
        preds.forEach((p, i) => { rail += this._predField(p, i); });
      } else if (Object.keys(strata).length > 1) {
        const opts = Object.keys(strata).map((k) => `<option value="${esc(k)}"${k === key ? " selected" : ""}>${esc(strata[k].display || k)}</option>`).join("");
        rail += `<div class="field"><div class="flabel">${esc(m.selector || "Risk group")}${m.selector_info ? ` <button class="info-dot" data-info="${attr(m.selector_info)}" aria-label="About the risk groups">i</button>` : ""}</div><select id="strat">${opts}</select></div>`;
      }
      const lbl = this._mode === "cosy" ? "Seizure-free interval" : "Months since event";
      const xmax = ax[this._mode];
      const mo = Math.min(this._month, xmax);
      rail += `<div class="field"><div class="flabel" style="justify-content:space-between"><span>${lbl}</span><span class="pill" id="hzpill">${mo} mo</span></div>
        <input type="range" id="hz" min="0" max="${xmax}" step="1" value="${mo}"></div>`;
      // metrics
      const cumArr = seriesArr(s.cum, ax.cum);
      const ciLo = s.cum_lo ? seriesArr(s.cum_lo, ax.cum) : null, ciHi = s.cum_hi ? seriesArr(s.cum_hi, ax.cum) : null;
      const ciTxt = (mm) => (ciLo && ciHi) ? `95% CI ${fmtPct(ciLo[mm])}–${fmtPct(ciHi[mm])}` : "";
      rail += `<div class="scorewrap">
        ${preds.length && !m.hide_score ? `<div class="metric"><div class="k">Total score</div><div class="v" id="scoreN">${fmtScore(this._score)}</div></div>` : `<div class="metric"><div class="k">${esc(m.selector || "Risk group")}</div><div class="v" style="font-size:${m.hide_score ? "16px;line-height:1.25" : "22px"}">${esc(s.display || key)}</div><div class="v" id="scoreN" hidden>${fmtScore(this._score)}</div>${s.info ? `<div class="stratinfo" style="font-size:12px;color:var(--muted);margin-top:8px;line-height:1.5;font-family:var(--sans)">${esc(s.info)}</div>` : ""}</div>`}
        ${s.no_cum ? `<div class="metric sm"><div class="k">COSY at <span id="atmo">${mo}</span> mo seizure-free</div><div class="v" id="cumAt">${fmtPct(seriesArr(s.cosy, ax.cosy)[mo])}</div></div>` : `<div class="metric sm"><div class="k">${isMort ? "Cumulative mortality" : "Cumulative risk"} at <span id="atmo">${mo}</span> mo</div><div class="v" id="cumAt">${fmtPct(cumArr[mo])}</div><div class="cisub" id="cumCI">${ciTxt(mo)}</div></div>`}</div>`;
      // verdict — the driving-orientation panel is COSY/seizure-specific; suppress it for mortality curves.
      const noCosy = !!s.no_cosy;
      const cosyArr = seriesArr(s.cosy, ax.cosy);
      const g1 = noCosy ? null : firstBelow(cosyArr, th.group1), g2 = noCosy ? null : firstBelow(cosyArr, th.group2);
      if (!isMort) rail += `<div class="verdict">
        <div class="vhead">Driving orientation &middot; seizure-free interval <button class="info-dot" data-info="${attr(COSY_INFO)}" aria-label="About COSY and the orientation cut-offs">i</button></div>
        <div class="vrow"><span class="lab"><i style="background:var(--amber-deep)"></i><span class="lt"><b>Group 1</b><span class="t">private &middot; COSY &lt; ${th.group1}%</span></span></span><span class="val" style="color:var(--amber-deep)">${noCosy ? "—" : fmtMo(g1)}</span></div>
        <div class="vrow"><span class="lab"><i style="background:var(--red)"></i><span class="lt"><b>Group 2</b><span class="t">commercial &middot; COSY &lt; ${th.group2}%</span></span></span><span class="val" style="color:var(--red)">${noCosy ? "—" : fmtMo(g2)}</span></div>
        <div class="vnote">${noCosy ? "COSY is not available for this subgroup — cumulative risk only." : `${th.group1}% and ${th.group2}% are orientation cut-offs used in some jurisdictions — not established limits. Local laws and guidelines apply.`}</div></div>`;
      else if (m.note) rail += `<div class="warn">${esc(m.note)}</div>`;
      this._rail.innerHTML = rail;

      // panel
      this._G = plotGeo();
      this._panel.innerHTML = `<div class="panelhead"><div class="seg modeseg" id="mode"></div><div class="legend" id="legend"></div></div>
        <div class="plotwrap" id="plotwrap"><svg class="plot" id="plot" viewBox="0 0 ${this._G.W} ${this._G.H}" role="img" aria-label="Risk curve by month"></svg><div class="tip" id="tip"></div></div>
        <p class="hint">Move the cursor across the curve to read the risk at any month.</p>`;

      // wire
      this._rail.querySelectorAll(".seg[data-pi]").forEach((seg) => seg.addEventListener("click", (e) => {
        const b = e.target.closest("button"); if (!b) return;
        const pi = +seg.dataset.pi; this._predSel[pi] = +b.dataset.oi;
        this._score = this._scoreFromSel(); this._renderCurve();
      }));
      const strat = this._rail.querySelector("#strat");
      if (strat) strat.addEventListener("change", (e) => { this._stratKey = e.target.value; this._renderCurve(); });
      const hz = this._rail.querySelector("#hz");
      hz.style.setProperty("--fill", (mo / xmax * 100) + "%");
      hz.addEventListener("input", (e) => {
        this._month = +e.target.value; const mm = Math.min(this._month, xmax);
        e.target.style.setProperty("--fill", (mm / xmax * 100) + "%");
        this._rail.querySelector("#hzpill").textContent = mm + " mo";
        this._rail.querySelector("#atmo").textContent = mm;
        this._rail.querySelector("#cumAt").textContent = fmtPct(s.no_cum ? seriesArr(s.cosy, ax.cosy)[mm] : cumArr[mm]);
        const ciEl = this._rail.querySelector("#cumCI"); if (ciEl) ciEl.textContent = ciTxt(mm);
        this._drawCurve();
      });
      const cumLabel = isMort ? "Cumulative mortality" : "Cumulative risk";
      seg2(this._panel.querySelector("#mode"), s.no_cum ? [{ l: "COSY", v: "cosy" }] : (s.no_cosy || isMort ? [{ l: cumLabel, v: "cum" }] : [{ l: cumLabel, v: "cum" }, { l: "COSY", v: "cosy" }]), this._mode, (v) => { this._mode = v; this._renderCurve(); });
      this._drawCurve();
      this._bindHover(cumArr, cosyArr, ax, th, cosyMax);
    }

    /* ---------------- COX (predictors -> personalised survival + COSY) ---------------- */
    // Optional model.variants = alternative outcome definitions of the same tool (e.g. WAMS:
    // disabling seizures vs any seizures incl. auras). The active variant's fields override the
    // top-level model; values of inputs that share a `key` carry over when switching.
    _coxModel() {
      const m = this.data.model, vs = m.variants;
      if (!Array.isArray(vs) || !vs.length) return m;
      if (this._variant == null || this._variant >= vs.length) this._variant = 0;
      return Object.assign({}, m, vs[this._variant]);
    }

    _renderCox() {
      const d = this.data, top = d.model, m = this._coxModel();
      const inputs = m.inputs || [];
      if (this._mode == null) this._mode = "cum";
      if (this._month == null) this._month = 12;
      if (!this._coxVal || this._coxVal.length !== inputs.length || this._coxFor !== this._variant) {
        const keep = this._coxKeep || {};
        this._coxVal = inputs.map((inp) => {
          const prev = inp.key != null ? keep[inp.key] : undefined;
          if (prev != null) return inp.type === "number" ? Math.min(inp.max != null ? inp.max : prev, Math.max(inp.min != null ? inp.min : prev, prev)) : prev;
          if (inp.type === "binary") return inp.default != null ? inp.default : 0;
          if (inp.type === "choice") return inp.default != null ? inp.default : (((inp.options || [])[0] || {}).value || 0);
          return inp.default != null ? inp.default : (inp.min || 0);
        });
        this._coxFor = this._variant;
      }

      // rail — outcome switch (if any), then predictor inputs; outputs go into #coxout
      let rail = "";
      const vs = top.variants;
      if (Array.isArray(vs) && vs.length > 1) {
        const vinfo = top.variant_info ? ` <button class="info-dot" data-info="${attr(top.variant_info)}" aria-label="About the two models">i</button>` : "";
        rail += `<div class="field"><div class="flabel">${esc(top.variant_label || "Outcome")}${vinfo}</div><div class="seg stack" id="coxvar">${vs.map((v, k) => `<button data-k="${k}"${k === this._variant ? ' class="on"' : ""}>${esc(v.label || v.key || "Model " + (k + 1))}</button>`).join("")}</div>${m.variant_note ? `<div class="warn" style="margin-top:8px">${esc(m.variant_note)}</div>` : ""}</div>`;
      }
      inputs.forEach((inp, i) => {
        const info = inp.info ? ` <button class="info-dot" data-info="${attr(inp.info)}" aria-label="About ${attr(inp.name)}">i</button>` : "";
        if (inp.type === "binary") {
          rail += `<div class="field"><div class="flabel">${esc(inp.name)}${info}</div><div class="seg" data-ci="${i}">
            <button data-v="0"${+this._coxVal[i] === 0 ? ' class="on"' : ""}>${esc(inp.off || "No")}</button>
            <button data-v="1"${+this._coxVal[i] === 1 ? ' class="on"' : ""}>${esc(inp.on || "Yes")}</button></div></div>`;
        } else if (inp.type === "choice") {
          rail += `<div class="field"><div class="flabel">${esc(inp.name)}${info}</div><div class="seg${inp.layout === "row" ? "" : " stack"}" data-ci="${i}">` +
            (inp.options || []).map((o) => `<button data-v="${o.value}"${+this._coxVal[i] === +o.value ? ' class="on"' : ""}>${esc(o.label)}</button>`).join("") + `</div></div>`;
        } else {
          const v = this._coxVal[i], mn = +inp.min, mx = +inp.max;
          rail += `<div class="field"><div class="flabel" style="justify-content:space-between"><span>${esc(inp.name)}${info}</span><span class="pill" id="cip${i}">${v}${inp.unit ? " " + esc(inp.unit) : ""}</span></div>
            <input type="range" class="coxnum" data-ci="${i}" min="${inp.min}" max="${inp.max}" step="${inp.step || 1}" value="${v}" style="--fill:${(v - mn) / ((mx - mn) || 1) * 100}%"></div>`;
        }
      });
      rail += `<div id="coxout"></div>`;
      this._rail.innerHTML = rail;

      // wire inputs. Sliders and buttons update the outputs IN PLACE: rebuilding the rail while
      // a range input is being dragged destroys it, so the drag stopped after one step (desktop
      // and touch). Only the outcome switch rebuilds the rail (its inputs differ).
      const sw = this._rail.querySelector("#coxvar");
      if (sw) sw.addEventListener("click", (e) => {
        const b = e.target.closest("button"); if (!b) return;
        const k = +b.dataset.k; if (k === this._variant) return;
        const keep = this._coxKeep || (this._coxKeep = {});
        (this._coxModel().inputs || []).forEach((inp, i) => { if (inp.key != null) keep[inp.key] = this._coxVal[i]; });
        this._variant = k; this._renderCox();
      });
      this._rail.querySelectorAll(".seg[data-ci]").forEach((seg) => seg.addEventListener("click", (e) => {
        const b = e.target.closest("button"); if (!b) return;
        this._coxVal[+seg.dataset.ci] = +b.dataset.v;
        seg.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
        this._coxOutputs();
      }));
      this._rail.querySelectorAll(".coxnum").forEach((r) => r.addEventListener("input", (e) => {
        const i = +e.target.dataset.ci, inp = inputs[i], mn = +e.target.min, mx = +e.target.max;
        this._coxVal[i] = +e.target.value;
        e.target.style.setProperty("--fill", (this._coxVal[i] - mn) / ((mx - mn) || 1) * 100 + "%");
        const pill = this._rail.querySelector("#cip" + i); if (pill) pill.textContent = this._coxVal[i] + (inp.unit ? " " + inp.unit : "");
        this._coxOutputs();
      }));
      this._coxOutputs();
    }

    // Recompute the personalised curve and redraw outputs (month slider, metrics, driving
    // verdict, plot) without touching the predictor inputs.
    _coxOutputs() {
      const d = this.data, m = this._coxModel(), th = d.thresholds || { group1: 20, group2: 2 };
      const inputs = m.inputs || [];
      const H0 = m.baseline_H0 || [];
      const Hget = (mo) => H0[Math.max(0, Math.min(mo, H0.length - 1))] || 0;
      const ax = { cum: m.month_max_cum || 120, cosy: m.month_max_cosy || 108 };
      const cosyMax = m.cosy_axis_max || COSY_AXIS;
      const HZ = m.horizon_months || 12;
      const LP = inputs.reduce((a, i, idx) => a + i.coef * Number(this._coxVal[idx]), 0);
      const eLP = Math.exp(LP);
      const Sf = (mo) => Math.exp(-Hget(mo) * eLP);
      const cum = [], cosy = [];
      for (let mo = 0; mo <= ax.cum; mo++) cum[mo] = 100 * (1 - Sf(mo));
      for (let mo = 0; mo <= ax.cosy; mo++) { const s0 = Sf(mo); cosy[mo] = s0 > 0 ? 100 * (1 - Sf(mo + HZ) / s0) : 0; }
      const s = { cum, cosy };
      // 95% CI band. SE of log H(t|x): s(t,x)^2 = ci_se_base[t]^2 + Σ ci_var_i·(x_i − ref_i)^2.
      // ci_type "cll" (default): symmetric on log(−log S). ci_type "log": symmetric on log S
      // (R survfit default), i.e. S·exp(±1.96·H·s), upper survival capped at 100%.
      if (m.ci_se_base) {
        const seB = m.ci_se_base, cl = [], ch = [], logType = m.ci_type === "log";
        const varSum = inputs.reduce((a, inp, idx) => a + (inp.ci_var || 0) * Math.pow(Number(this._coxVal[idx]) - (inp.ref || 0), 2), 0);
        for (let mm2 = 0; mm2 <= ax.cum; mm2++) {
          const H = Hget(mm2);
          if (H <= 0) { cl[mm2] = cum[mm2]; ch[mm2] = cum[mm2]; continue; }
          const SE = Math.sqrt(Math.pow(seB[Math.min(mm2, seB.length - 1)] || 0, 2) + varSum);
          if (logType) {
            const Hx = H * eLP, Sx = Math.exp(-Hx);
            cl[mm2] = 100 * (1 - Math.min(1, Sx * Math.exp(1.96 * Hx * SE)));   // lower cumulative risk
            ch[mm2] = 100 * (1 - Sx * Math.exp(-1.96 * Hx * SE));               // upper cumulative risk
          } else {
            const cllv = Math.log(H) + LP;
            cl[mm2] = 100 * (1 - Math.exp(-Math.exp(cllv - 1.96 * SE)));   // lower cumulative risk (higher survival)
            ch[mm2] = 100 * (1 - Math.exp(-Math.exp(cllv + 1.96 * SE)));   // upper cumulative risk
          }
        }
        s.cum_lo = cl; s.cum_hi = ch;
      }
      this._cur = { s, th, ax, cosyMax };

      const lbl = this._mode === "cosy" ? "Seizure-free interval" : "Months since withdrawal";
      const xmax = ax[this._mode];
      const mo = Math.min(this._month, xmax);
      const sf = (mm) => Math.max(0, 100 - cum[Math.min(mm, ax.cum)]);
      const g1 = firstBelow(cosy, th.group1), g2 = firstBelow(cosy, th.group2);
      const out = this._rail.querySelector("#coxout");
      out.innerHTML = `<div class="field"><div class="flabel" style="justify-content:space-between"><span>${lbl}</span><span class="pill" id="hzpill">${mo} mo</span></div>
        <input type="range" id="hz" min="0" max="${xmax}" step="1" value="${mo}" style="--fill:${mo / xmax * 100}%"></div>
        <div class="scorewrap">
        <div class="metric"><div class="k">${esc(m.sf_label || "Seizure-free at 2 yr · 4 yr")}</div><div class="v" style="font-size:26px">${sf(24).toFixed(0)}% &middot; ${sf(48).toFixed(0)}%</div></div>
        <div class="metric sm"><div class="k">Cumulative risk at <span id="atmo">${mo}</span> mo</div><div class="v" id="cumAt">${fmtPct(cum[mo])}</div></div></div>
        <div class="verdict">
        <div class="vhead">Driving orientation &middot; seizure-free interval <button class="info-dot" data-info="${attr(COSY_INFO)}" aria-label="About COSY and the orientation cut-offs">i</button></div>
        <div class="vrow"><span class="lab"><i style="background:var(--amber-deep)"></i><span class="lt"><b>Group 1</b><span class="t">private &middot; COSY &lt; ${th.group1}%</span></span></span><span class="val" style="color:var(--amber-deep)">${fmtMo(g1)}</span></div>
        <div class="vrow"><span class="lab"><i style="background:var(--red)"></i><span class="lt"><b>Group 2</b><span class="t">commercial &middot; COSY &lt; ${th.group2}%</span></span></span><span class="val" style="color:var(--red)">${fmtMo(g2)}</span></div>
        <div class="vnote">${th.group1}% and ${th.group2}% are orientation cut-offs used in some jurisdictions — not established limits. Local laws and guidelines apply.${m.cosy_note ? " " + esc(m.cosy_note) : ""}</div></div>`;

      // panel
      this._G = plotGeo();
      this._panel.innerHTML = `<div class="panelhead"><div class="seg modeseg" id="mode"></div><div class="legend" id="legend"></div></div>
        <div class="plotwrap" id="plotwrap"><svg class="plot" id="plot" viewBox="0 0 ${this._G.W} ${this._G.H}" role="img" aria-label="Personalised risk curve by month"></svg><div class="tip" id="tip"></div></div>
        <p class="hint">Adjust the predictors on the left — the curve recomputes. Move the cursor across it to read any month.</p>`;

      const hz = out.querySelector("#hz");
      hz.addEventListener("input", (e) => {
        this._month = +e.target.value; const mm = Math.min(this._month, xmax);
        e.target.style.setProperty("--fill", (mm / xmax * 100) + "%");
        out.querySelector("#hzpill").textContent = mm + " mo";
        out.querySelector("#atmo").textContent = mm;
        out.querySelector("#cumAt").textContent = fmtPct(cum[mm]);
        this._drawCurve();
      });
      seg2(this._panel.querySelector("#mode"), [{ l: "Cumulative risk", v: "cum" }, { l: "COSY", v: "cosy" }], this._mode, (v) => { this._mode = v; this._coxOutputs(); });
      this._drawCurve();
      this._bindHover(cum, cosy, ax, th, cosyMax);
    }

    _drawCurve() {
      const { s, th, ax, cosyMax } = this._cur;
      const mode = this._mode, cosy = mode === "cosy";
      const arr = seriesArr(cosy ? s.cosy : s.cum, ax[mode]);
      const xmax = ax[mode], ymax = cosy ? cosyMax : 100;
      const G = this._G || GEO, { W, H, pL, pR, pT, pB } = G;
      const fs = W < 800 ? 1.5 : 1;               // enlarge fonts on the taller phone geometry
      const f = (n) => (n * fs).toFixed(1);
      const X = (mo) => pL + (mo / xmax) * (W - pL - pR);
      const Y = (v) => pT + (1 - Math.min(v, ymax) / ymax) * (H - pT - pB);
      let g = "";
      const ystep = ymax <= 40 ? 10 : 20;
      for (let y = 0; y <= ymax + .01; y += ystep) { const yy = Y(y); g += `<line x1="${pL}" y1="${yy}" x2="${W - pR}" y2="${yy}" stroke="#eef2f6"/><text x="${pL - 8}" y="${yy + 3.5 * fs}" text-anchor="end" font-size="${f(12.5)}" fill="#8a97a4">${y}%</text>`; }
      const xstep = xmax <= 24 ? 6 : (fs > 1 ? (xmax <= 72 ? 12 : xmax <= 150 ? 24 : 36) : 12);
      for (let x = 0; x <= xmax; x += xstep) g += `<text x="${X(x)}" y="${H - pB + 18 * fs}" text-anchor="middle" font-size="${f(12.5)}" fill="#8a97a4">${x}</text>`;
      g += `<text x="${(pL + W - pR) / 2}" y="${H - 4 * fs}" text-anchor="middle" font-size="${f(13)}" font-weight="600" fill="#5c6b7a">${cosy ? "months seizure-free" : "months since event"}</text>`;
      const yMid = pT + (H - pT - pB) / 2;
      const _yTitle = cosy ? "chance of seizure in next year (%)" : (this.data.model.curve_metric === "mortality" ? "cumulative mortality (%)" : "cumulative seizure risk (%)");
      g += `<text x="${15 * fs}" y="${yMid}" transform="rotate(-90 ${15 * fs} ${yMid})" text-anchor="middle" font-size="${f(13)}" font-weight="600" fill="#5c6b7a">${_yTitle}</text>`;
      const hasCI = !cosy && s.cum_lo && s.cum_hi;
      const loArr = hasCI ? seriesArr(s.cum_lo, ax.cum) : null, hiArr = hasCI ? seriesArr(s.cum_hi, ax.cum) : null;
      if (hasCI) {
        // 95% CI band: forward along the upper bound, back along the lower bound
        const N = arr.length - 1;
        let ci = `M ${X(0)} ${Y(hiArr[0])}`;
        for (let mo = 0; mo <= N; mo++) ci += ` L ${X(mo)} ${Y(hiArr[mo])}`;
        for (let mo = N; mo >= 0; mo--) ci += ` L ${X(mo)} ${Y(loArr[mo])}`;
        g += `<path d="${ci} Z" fill="rgba(31,131,230,.17)"/>`;
        let plo = "", phi = "";
        for (let mo = 0; mo <= N; mo++) { plo += (mo ? " L" : "M") + ` ${X(mo)} ${Y(loArr[mo])}`; phi += (mo ? " L" : "M") + ` ${X(mo)} ${Y(hiArr[mo])}`; }
        g += `<path d="${plo}" fill="none" stroke="rgba(31,131,230,.5)" stroke-width="${1 * fs}" stroke-dasharray="3 3"/><path d="${phi}" fill="none" stroke="rgba(31,131,230,.5)" stroke-width="${1 * fs}" stroke-dasharray="3 3"/>`;
      } else {
        let pa = `M ${X(0)} ${Y(0)}`; arr.forEach((v, mo) => { pa += ` L ${X(mo)} ${Y(v)}`; }); pa += ` L ${X(arr.length - 1)} ${Y(0)} Z`;
        g += `<path d="${pa}" fill="${cosy ? "rgba(224,145,43,.10)" : "rgba(31,131,230,.10)"}"/>`;
      }
      if (cosy) [[th.group1, "#b26a06"], [th.group2, "#b02020"]].forEach(([t, c]) => { if (t > ymax) return; const yy = Y(t); g += `<line x1="${pL}" y1="${yy}" x2="${W - pR}" y2="${yy}" stroke="${c}" stroke-width="1" stroke-dasharray="4 4"/><text x="${W - pR}" y="${yy - 5}" text-anchor="end" font-size="${f(10.5)}" fill="${c}">${t}%</text>`; });
      let pc = ""; arr.forEach((v, mo) => { pc += (mo ? " L" : "M") + ` ${X(mo)} ${Y(v)}`; });
      g += `<path d="${pc}" fill="none" stroke="${cosy ? "#e0912b" : "#1f83e6"}" stroke-width="${2.4 * fs}" stroke-linejoin="round" stroke-linecap="round"/>`;
      const mm = Math.min(this._month, xmax);
      g += `<line x1="${X(mm)}" y1="${pT}" x2="${X(mm)}" y2="${H - pB}" stroke="#c7d3de" stroke-width="1" stroke-dasharray="2 3"/><circle cx="${X(mm)}" cy="${Y(arr[mm])}" r="${5 * fs}" fill="${cosy ? "#e0912b" : "#1f83e6"}" stroke="#fff" stroke-width="${2 * fs}"/>`;
      // hover marker (moves with the cursor; hidden until first hover)
      g += `<circle id="hovdot" r="${7 * fs}" fill="#ff7a1a" stroke="#fff" stroke-width="${2.5 * fs}" style="display:none;pointer-events:none"/>`;
      this._panel.querySelector("#plot").innerHTML = g;
      const lg = this._panel.querySelector("#legend");
      const _lgLabel = this.data.model.curve_metric === "mortality" ? "cumulative mortality" : "cumulative risk";
      lg.innerHTML = cosy ? `<span><span class="ln amb"></span>COSY</span><span><span class="ln" style="border-color:#b26a06;border-top-style:dashed"></span>orientation cut-offs</span>` : `<span><span class="ln"></span>${_lgLabel}</span>${hasCI ? `<span><span class="ln" style="border:0;width:16px;height:10px;background:rgba(31,131,230,.17)"></span>95% CI</span>` : ""}`;
    }

    _bindHover(cumArr, cosyArr, ax, th) {
      const wrap = this._panel.querySelector("#plotwrap"), svg = this._panel.querySelector("#plot"), tip = this._panel.querySelector("#tip");
      const hide = () => { tip.classList.remove("show"); const dot = svg.querySelector("#hovdot"); if (dot) dot.style.display = "none"; };
      const move = (ev) => {
        const G = this._G || GEO;
        const cx = ev.touches ? (ev.touches[0] && ev.touches[0].clientX) : ev.clientX;
        const cy = ev.touches ? (ev.touches[0] && ev.touches[0].clientY) : ev.clientY;
        if (cx == null) return;
        const r = svg.getBoundingClientRect(); const scale = r.width / G.W;
        const px = (cx - r.left) / scale; const xmax = ax[this._mode];
        const mo = Math.round((px - G.pL) / (G.W - G.pL - G.pR) * xmax);
        if (mo < 0 || mo > xmax) { hide(); return; }
        const cumV = cumArr[Math.min(mo, cumArr.length - 1)], cosyV = cosyArr[Math.min(mo, cosyArr.length - 1)];
        const _s = this._cur.s, _lo = _s.cum_lo ? seriesArr(_s.cum_lo, ax.cum) : null, _hi = _s.cum_hi ? seriesArr(_s.cum_hi, ax.cum) : null;
        // COSY (and its driving zone) only for scores that actually report it; otherwise show what IS presented.
        const isMort = this.data.model.curve_metric === "mortality";
        const showCosy = !isMort && !_s.no_cosy && cosyArr && cosyArr.length > 0;
        const cumLabel = isMort ? "Cumulative mortality" : "Cumulative";
        const ciRow = (_lo && _hi) ? `<div class="r" style="opacity:.8"><span>95% CI</span><b>${fmtPct(_lo[Math.min(mo, _lo.length - 1)])}–${fmtPct(_hi[Math.min(mo, _hi.length - 1)])}</b></div>` : "";
        const cosyRow = showCosy ? `<div class="r"><span>COSY</span><b>${fmtPct(cosyV)}</b></div>` : "";
        const zoneRow = showCosy ? (([zn, zs]) => `<div class="z" style="${zs}">${zn}</div>`)(zoneFor(cosyV, th)) : "";
        tip.innerHTML = `<div class="d">Month ${mo}</div><div class="r"><span>${cumLabel}</span><b>${fmtPct(cumV)}</b></div>${ciRow}${cosyRow}${zoneRow}`;
        const ymax = this._mode === "cosy" ? this._cur.cosyMax : 100; const useV = this._mode === "cosy" ? cosyV : cumV;
        const dx = G.pL + (mo / xmax) * (G.W - G.pL - G.pR);
        const dy = G.pT + (1 - Math.min(useV, ymax) / ymax) * (G.H - G.pT - G.pB);
        tip.style.left = (dx * scale) + "px";
        tip.style.top = (dy * scale) + "px";
        tip.classList.add("show");
        const dot = svg.querySelector("#hovdot"); if (dot) { dot.setAttribute("cx", dx); dot.setAttribute("cy", dy); dot.style.display = ""; }
        if (ev.touches) ev.preventDefault();
      };
      wrap.addEventListener("mousemove", move);
      wrap.addEventListener("mouseleave", hide);
      wrap.addEventListener("touchstart", move, { passive: false });
      wrap.addEventListener("touchmove", move, { passive: false });
    }

    /* ---------------- SCORE ---------------- */
    _renderScore() {
      const d = this.data, m = d.model, preds = d.predictors || [], rows = m.rows || [];
      const isRange = m.score_type === "range";
      const rowFor = (sc) => isRange
        ? rows.find((r) => sc >= (r.lo != null ? r.lo : -1e9) && sc <= (r.hi != null ? r.hi : 1e9)) || null
        : rows.reduce((best, r) => (Number(r.score) === sc ? r : best), null);
      if (this._score == null) this._score = preds.length ? preds.reduce((a, p) => a + Number((p.options || [{}])[0].points || 0), 0) : Number((rows[0] || {}).score || 0);

      let rail = "";
      if (preds.length) { preds.forEach((p, i) => { rail += this._predField(p, i); }); }
      else { rail += `<div class="field"><div class="flabel">Select score</div><select id="scoreSel">${rows.map((r) => `<option value="${r.score}">${esc(r.label)}</option>`).join("")}</select></div>`; }
      const row = rowFor(this._score), band = riskBand(row);
      const recs = m.recommendation || null;
      const rec = recs ? (recs.find((r) => this._score >= (r.lo != null ? r.lo : -1e9) && this._score <= (r.hi != null ? r.hi : 1e9)) || null) : null;
      const recColor = (t) => t === "high" ? "var(--red)" : t === "med" ? "var(--amber-deep)" : "var(--green)";
      rail += `<div class="scorewrap"><div class="metric"><div class="k">${esc(preds.length ? "Total score" : "Score")}</div><div class="v" id="scoreN">${fmtScore(this._score)}</div>${band ? `<div class="band"><span class="d" style="background:${band.c}"></span><span style="color:${band.c}">${band.n}</span></div>` : ``}</div>
        ${recs ? `<div class="metric sm"><div class="k">Recommendation</div><div class="v" style="font-size:14px;line-height:1.25;color:${rec ? recColor(rec.tone) : "var(--muted)"}">${rec ? esc(rec.text) : "—"}</div></div>` : `<div class="metric sm"><div class="k">${esc(m.metric_label || ("Risk at " + (m.horizon || "horizon")))}</div><div class="v" id="riskN"${row && row.disp && row.pct == null ? ' style="font-size:22px;line-height:1.2"' : ""}>${row ? (row.disp ? esc(row.disp) : (row.pct != null ? fmtPct(row.pct) : "—")) : "—"}</div>${row && row.ci ? `<div class="cisub" id="riskCI">95% CI ${esc(row.ci)}</div>` : ""}</div>`}</div>`;
      if (m.note) rail += `<div class="warn">${esc(m.note)}</div>`;
      this._rail.innerHTML = rail;

      if (recs) {
        this._panel.innerHTML = `<div class="panelhead"><div class="flabel" style="margin:0">Author recommendation</div></div>
          <div class="reccard" style="border-color:${rec ? recColor(rec.tone) : "var(--line)"};color:${rec ? recColor(rec.tone) : "var(--ink)"}">${rec ? esc(rec.text) : "Enter values to see the recommendation."}</div>
          <div class="recrules">${recs.map((r) => `<div class="recrule${r === rec ? " on" : ""}"><span class="rk">Score ${r.lo}${r.hi >= 9999 ? "+" : (r.hi === r.lo ? "" : "&ndash;" + r.hi)}</span><span class="rt">${esc(r.text)}</span></div>`).join("")}</div>`;
      } else if (preds.length) {
        const minPts = preds.map((p) => Math.min(...(p.options || [{ points: 0 }]).map((o) => Number(o.points) || 0)));
        const base = minPts.reduce((a, b) => a + b, 0);
        const items = preds.map((p, i) => { const o = (p.options || [])[this._predSel[i]] || {}; const contrib = (Number(o.points) || 0) - minPts[i]; return { name: p.name, label: o.label, contrib, on: contrib > 0, wlabel: (contrib >= 0 ? "+" : "") + contrib + " pts" }; });
        const link = (pts) => { const r = rowFor(pts); return r && r.pct != null ? r.pct : 0; };
        const dispFn = (pts) => { const r = rowFor(pts); return r ? (r.disp ? r.disp : (r.pct != null ? fmtPct(r.pct) : "—")) : "—"; };
        const vizInfo = m.viz_info || "Each risk factor adds points. The waterfall (left) starts at the baseline risk and steps up as each active factor pushes the total score into a higher risk band; the donut (right) shows those factors as wedges summing to the predicted risk in the centre.";
        this._panel.innerHTML = `<div class="panelhead"><div class="flabel" style="margin:0">${esc(m.viz_title || "Risk breakdown")}${m.horizon ? " &middot; at " + esc(m.horizon) : ""} <button class="info-dot" data-info="${attr(vizInfo)}" aria-label="How to read this chart">i</button></div></div>
          <div class="fviz" style="display:flex;flex-direction:column;gap:24px;max-width:780px">
            <div style="width:100%"><svg id="fwater" role="img" aria-label="Contribution waterfall" style="width:100%"></svg></div>
            <div style="text-align:center"><svg id="fdonut" viewBox="0 0 300 292" style="max-width:330px" role="img" aria-label="Risk donut"></svg></div>
          </div>`;
        const maxScore = preds.reduce((a, p) => a + Math.max(...(p.options || [{ points: 0 }]).map((o) => Number(o.points) || 0)), 0);
        this._drawWaterfall({ base, items }, link, { axis: "points", axisMax: maxScore });
        this._drawDonut({ base, items }, link, dispFn);
      } else {
        this._panel.innerHTML = `<div class="panelhead"><div class="flabel" style="margin:0">Risk by group${m.horizon ? " &middot; at " + esc(m.horizon) : ""}</div></div>
          <div class="plotwrap"><svg class="plot" id="plot" viewBox="0 0 ${GEO.W} ${20 + rows.length * 44}" role="img" aria-label="Risk by group"></svg></div>`;
        this._drawBars(rows, row);
      }

      this._rail.querySelectorAll(".seg[data-pi]").forEach((seg) => seg.addEventListener("click", (e) => {
        const b = e.target.closest("button"); if (!b) return; const pi = +seg.dataset.pi; this._predSel[pi] = +b.dataset.oi;
        this._score = this._scoreFromSel(); this._renderScore();
      }));
      const sel = this._rail.querySelector("#scoreSel");
      if (sel) sel.addEventListener("change", (e) => { this._score = +e.target.value; this._renderScore(); });
    }

    /* ---------------- FORMULA (regression: dropdown + slider inputs) ---------------- */
    _renderFormula() {
      const d = this.data, m = d.model, preds = d.predictors || [];
      if (!this._predSel) this._predSel = preds.map(() => 0);
      if (!this._slider) this._slider = preds.map((p) => (p.type === "slider" || p.type === "number") ? (p.default != null ? p.default : (p.min || 0)) : 0);
      let rail = "";
      for (let i = 0; i < preds.length;) {
        const p = preds[i];
        // Chip group: collapse a run of consecutive binary predictors sharing p.chipgroup
        // into one compact wrap of toggle chips (e.g. medications, comorbidities).
        if (p.chipgroup) {
          const g = p.chipgroup, gi = p.group_info, items = [];
          while (i < preds.length && preds[i].chipgroup === g) { items.push(i); i++; }
          rail += `<div class="field"><div class="flabel"><span>${esc(g)}${gi ? ` <button class="info-dot" data-info="${attr(gi)}" aria-label="About ${esc(g)}">i</button>` : ""}</span></div>` +
            `<div class="chipwrap">` + items.map((idx) => {
              const pp = preds[idx], on = this._predSel[idx] === 1;
              return `<button class="chip${on ? " on" : ""}" data-ci="${idx}"${(pp.assess || pp.info) ? ` title="${attr(pp.assess || pp.info)}"` : ""}>${esc(pp.chip_label || pp.name)}</button>`;
            }).join("") + `</div></div>`;
          continue;
        }
        if (p.type === "slider") {
          const v = this._slider[i], mn = p.min || 0, mx = p.max != null ? p.max : 10;
          rail += `<div class="field"><div class="flabel" style="justify-content:space-between"><span>${esc(p.name)}${(p.assess || p.info) ? ` <button class="info-dot" data-info="${attr(p.assess || p.info)}" aria-label="About ${esc(p.name)}">i</button>` : ""}</span><span class="pill" id="sl${i}v">${v}${p.unit ? " " + esc(p.unit) : ""}</span></div>
            <input type="range" class="slpred" data-si="${i}" min="${mn}" max="${mx}" step="${p.step || 1}" value="${v}" style="--fill:${(v - mn) / (mx - mn) * 100}%"></div>`;
        } else if (p.type === "number") {
          rail += `<div class="field"><div class="flabel"><span>${esc(p.name)}${(p.assess || p.info) ? ` <button class="info-dot" data-info="${attr(p.assess || p.info)}" aria-label="About ${esc(p.name)}">i</button>` : ""}</span></div>
            <input type="number" class="numpred" data-ni="${i}" value="${this._slider[i]}" step="${p.step || "any"}"${p.min != null ? ` min="${p.min}"` : ""} inputmode="decimal"></div>`;
        } else rail += this._predField(p, i);
        i++;
      }
      rail += `<div class="scorewrap" id="fmetrics"></div>`;
      if (m.note) rail += `<div class="warn">${esc(m.note)}</div>`;
      this._rail.innerHTML = rail;
      const vizInfo = m.viz_info || "Each risk factor you select adds a coloured contribution. The waterfall (left) starts from the baseline risk and steps up with each active factor, so you can see which factors drive this patient's risk and by how much. The donut (right) shows the same factors as wedges summing to the total predicted risk in the centre.";
      // One donut per horizon. surv models always; other links opt in via donut_tone (existing
      // multi-output cloglog models without it keep their single-donut rendering).
      const multiDonut = m.type === "surv" || (m.donut_tone && (m.outputs || []).length > 1);
      const survViz = multiDonut, relViz = m.type === "relrisk";
      this._panel.innerHTML = `<div class="panelhead"><div class="flabel" style="margin:0">${esc(m.panel_title || "Predicted risk")} <button class="info-dot" data-info="${attr(vizInfo)}" aria-label="How to read this chart">i</button></div></div>
        <div class="fviz" style="display:flex;flex-direction:column;gap:24px;max-width:780px">
          ${survViz ? `<div id="fdonuts" style="display:flex;gap:14px;justify-content:center;flex-wrap:wrap"></div>` : ""}
          ${relViz ? `<div id="absrisk"></div>` : ""}
          <div style="width:100%"><svg id="fwater" role="img" aria-label="Contribution waterfall" style="width:100%"></svg></div>
          ${relViz ? `<div id="absdots" style="text-align:center;margin-top:4px"></div>` : ""}
          ${(survViz || relViz) ? "" : `<div style="text-align:center"><svg id="fdonut" viewBox="0 0 300 292" style="max-width:330px" role="img" aria-label="Risk donut"></svg></div>`}
        </div>`;
      this._formulaUpdate();
      this._rail.querySelectorAll(".seg[data-pi]").forEach((seg) => seg.addEventListener("click", (e) => {
        const b = e.target.closest("button"); if (!b) return; this._predSel[+seg.dataset.pi] = +b.dataset.oi; this._renderFormula();
      }));
      this._rail.querySelectorAll(".chipwrap .chip[data-ci]").forEach((ch) => ch.addEventListener("click", () => {
        const idx = +ch.dataset.ci; this._predSel[idx] = this._predSel[idx] === 1 ? 0 : 1;
        ch.classList.toggle("on", this._predSel[idx] === 1); this._formulaUpdate();
      }));
      this._rail.querySelectorAll(".slpred").forEach((sl) => sl.addEventListener("input", (e) => {
        const i = +e.target.dataset.si, mn = +e.target.min, mx = +e.target.max; this._slider[i] = +e.target.value;
        e.target.style.setProperty("--fill", (this._slider[i] - mn) / (mx - mn) * 100 + "%");
        const p = preds[i]; this._rail.querySelector("#sl" + i + "v").textContent = this._slider[i] + (p.unit ? " " + p.unit : "");
        this._formulaUpdate();
      }));
      this._rail.querySelectorAll(".numpred").forEach((nu) => nu.addEventListener("input", (e) => {
        const i = +e.target.dataset.ni, v = parseFloat(e.target.value); this._slider[i] = isFinite(v) ? v : 0; this._formulaUpdate();
      }));
    }

    // Per-predictor additive contribution to the linear predictor.
    // Supports: plain linear (coef*value / coef*points), transform:"exp",
    // spline (piecewise-linear anchors [[x,lp],...]), and coef_by/coefs
    // (a slider whose coefficient is selected by another choice predictor -> interaction).
    _predLpContrib(p, i) {
      if (Array.isArray(p.spline) && (p.type === "slider" || p.type === "number")) {
        const v = this._slider[i], a = p.spline;
        if (v <= a[0][0]) return a[0][1] + (v - a[0][0]) * (a[1][1] - a[0][1]) / (a[1][0] - a[0][0]);
        for (let k = 1; k < a.length; k++) if (v <= a[k][0]) { const p0 = a[k - 1], p1 = a[k]; return p0[1] + (p1[1] - p0[1]) * (v - p0[0]) / (p1[0] - p0[0]); }
        const n = a.length, p0 = a[n - 2], p1 = a[n - 1]; return p1[1] + (p1[1] - p0[1]) * (v - p1[0]) / (p1[0] - p0[0]);
      }
      const raw = (p.type === "slider" || p.type === "number") ? this._slider[i] : Number(((p.options || [])[this._predSel[i]] || {}).points || 0);
      const term = p.transform === "exp" ? Math.exp(raw) : raw;
      let coef = Number(p.coef) || 0;
      if (Array.isArray(p.coefs) && p.coef_by != null) coef = Number(p.coefs[this._predSel[p.coef_by]] || 0);
      return coef * term;
    }

    _formulaCompute() {
      const m = this.data.model, preds = this.data.predictors || [];
      const lp = preds.reduce((a, p, i) => a + this._predLpContrib(p, i), Number(m.intercept) || 0);
      let outs;
      if (m.type === "lookup") {
        const bands = m.bands || [];
        const b = bands.find((x) => lp < x.lt);
        const pct = b ? b.pct : (bands.length ? bands[bands.length - 1].pct : 0);
        outs = [{ label: (m.outputs && m.outputs[0] && m.outputs[0].label) || "Risk", pct, approx: true }];
      } else {
        outs = (m.outputs || []).map((o) => {
          let pct;
          if (m.type === "cloglog") pct = (1 - Math.pow(1 - o.F0, Math.exp(lp - (m.center || 0)))) * 100;
          else if (m.type === "surv") pct = Math.pow(1 - (o.F0 || 0), Math.exp(lp - (m.center || 0))) * 100;
          else if (m.type === "logistic") pct = 100 / (1 + Math.exp(-(lp + (o.intercept || 0))));
          else pct = lp;
          return { label: o.label, pct: Math.max(0, Math.min(100, pct)) };
        });
      }
      return { lp, outs };
    }

    // Map a linear predictor to a risk %, using the primary output and the model link.
    _linkRisk(lp) {
      const m = this.data.model, o = (m.outputs || [{}])[0] || {};
      if (m.type === "cloglog") return Math.max(0, Math.min(100, (1 - Math.pow(1 - (o.F0 || 0), Math.exp(lp - (m.center || 0)))) * 100));
      if (m.type === "surv") return Math.max(0, Math.min(100, Math.pow(1 - (o.F0 || 0), Math.exp(lp - (m.center || 0))) * 100));
      if (m.type === "logistic") return Math.max(0, Math.min(100, 100 / (1 + Math.exp(-(lp + (o.intercept || 0))))));
      if (m.type === "lookup") { const b = (m.bands || []).find((x) => lp < x.lt); return b ? b.pct : ((m.bands || []).length ? m.bands[m.bands.length - 1].pct : 0); }
      return Math.max(0, Math.min(100, lp));
    }
    // Per-predictor additive contribution to the linear predictor at the current selection.
    _formulaContribs() {
      const m = this.data.model, preds = this.data.predictors || [];
      const base = Number(m.intercept) || 0;
      const items = preds.map((p, i) => {
        const contrib = this._predLpContrib(p, i);
        const optLabel = (p.type === "slider" || p.type === "number") ? (this._slider[i] + (p.unit ? " " + p.unit : "")) : (((p.options || [])[this._predSel[i]] || {}).label || "");
        return { name: p.name, label: optLabel, contrib, on: Math.abs(contrib) > 1e-9 };
      });
      return { base, items };
    }

    _formulaUpdate() {
      const { lp, outs } = this._formulaCompute();
      const m = this.data.model;
      const mroot = this._rail.querySelector("#fmetrics");
      // Relative-risk model: output is a multiplier exp(lp - ref_lp) vs a reference profile,
      // not an absolute probability. Used when only adjusted (log) odds ratios are available.
      if (m.type === "relrisk") {
        const rr = Math.exp(lp - (Number(m.ref_lp) || 0));
        const fmtRR = (r) => "×" + (r >= 10 ? r.toFixed(0) : r.toFixed(2));
        if (mroot) mroot.innerHTML = `<div class="metric"><div class="k">${esc(m.rr_label || "Relative SUDEP risk")}</div><div class="v">${fmtRR(rr)}</div><div class="band"><span style="color:var(--muted);font-weight:600;font-size:11px">${esc(m.rr_ref_label || "vs an average person with epilepsy")}</span></div></div>`;
        this._drawAbsRisk(rr);
        this._drawLogOR(this._formulaContribs());
        const donut = this._panel.querySelector("#fdonut"); if (donut) donut.style.display = "none";
        return;
      }
      // per-calculator display precision (e.g. decimals:1 to match an authors' site that shows 7.1%)
      const dec = (this.data.meta && this.data.meta.decimals) || 0;
      this._pctDec = dec;
      if (mroot) {
        let cells = "";
        if (m.show_lp) cells += `<div class="metric"><div class="k">${esc(m.lp_label || "Combined value")}</div><div class="v">${lp.toFixed(1)}</div></div>`;
        cells += outs.map((o, i) => `<div class="metric${(i || m.show_lp) ? " sm" : ""}"><div class="k">${esc(o.label)}</div><div class="v">${o.approx ? "~" : ""}${fmtPctD(o.pct, dec)}</div></div>`).join("");
        mroot.innerHTML = cells;
      }
      const _cb = this._formulaContribs(), _link = (v) => this._linkRisk(v);
      const wopts = m.lp_points ? { axis: "points", baseLabel: m.wf_base || "Baseline patient", ptsScale: m.pts_scale || 1, ptsUnit: m.pts_unit || "pts" }
        : (m.type === "surv" ? { baseLabel: m.wf_base || "Baseline patient" } : undefined);
      this._drawWaterfall(_cb, _link, wopts);
      if (m.type === "surv" || (m.donut_tone && (m.outputs || []).length > 1)) { this._drawSurvDonuts(outs); }
      else { const donut = this._panel.querySelector("#fdonut"); if (donut) donut.style.display = ""; this._drawDonut(_cb, _link, dec ? (st) => fmtPctD(_link(st), dec) : undefined); }
    }

    // House-style risk donut (shared): arc = `pct`% of the ring in `color`, grey remainder.
    // Big centre value + coloured sub-word, a serif caption, and a muted footnote (the complement).
    _donutSVG({ pct, disp, centerSub, caption, footnote, color }) {
      const cx = 96, cy = 96, rad = 74, w = 24, frac = Math.max(0, Math.min(100, pct)) / 100;
      const a0 = -Math.PI / 2, a1 = a0 + frac * 2 * Math.PI;
      const track = `<circle cx="${cx}" cy="${cy}" r="${rad}" fill="none" stroke="#e7edf3" stroke-width="${w}"/>`;
      const arc = frac > 0.9999 ? `<circle cx="${cx}" cy="${cy}" r="${rad}" fill="none" stroke="${color}" stroke-width="${w}"/>` : (frac > 0 ? arcPath(cx, cy, rad, a0, a1, color, w) : "");
      const dispTxt = String(disp), fs = dispTxt.length > 3 ? 30 : 38;
      return `<div style="text-align:center">
        <svg viewBox="0 0 192 192" style="width:100%;max-width:180px" role="img" aria-label="${esc(caption || "")}: ${esc(dispTxt)} ${esc(centerSub || "")}">
          ${track}${arc}
          <text x="${cx}" y="${centerSub ? cy - 2 : cy + 12}" text-anchor="middle" font-family="var(--serif)" font-size="${fs}" fill="#1a2430">${esc(dispTxt)}</text>
          ${centerSub ? `<text x="${cx}" y="${cy + 22}" text-anchor="middle" font-family="var(--sans)" font-size="12.5" fill="${color}" font-weight="650">${esc(centerSub)}</text>` : ""}
        </svg>
        ${caption ? `<div style="font-family:var(--serif);font-size:15px;font-weight:700;color:#1a2430;margin-top:2px">${esc(caption)}</div>` : ""}
        ${footnote ? `<div style="font-family:var(--sans);font-size:11.5px;color:#7c8a98">${esc(footnote)}</div>` : ""}
      </div>`;
    }

    // Standalone points-waterfall (SVG string) for a single score total: each factor cascades
    // from 0, ending in a bold Total bar. Used to show a nomogram score building up.
    _scoreWaterfallSVG(items, total, color) {
      const rowH = 25, top = 8, labW = 132, plotW = 138, padR = 42, x0 = labW;
      const W = labW + plotW + padR, rows = items.length + 1, H = top + rows * rowH + 8;
      let cum = 0, maxCum = Math.max(total, 0.0001);
      items.forEach((it) => { cum += it.pts; maxCum = Math.max(maxCum, cum); });
      const axMax = Math.max(1, maxCum);
      const sx = (v) => x0 + (Math.max(0, Math.min(axMax, v)) / axMax) * plotW;
      let g = `<line x1="${x0}" y1="${top}" x2="${x0}" y2="${H - 14}" stroke="var(--azure-line)"/>`;
      let y = top, c = 0;
      items.forEach((it) => {
        const x1 = sx(c), x2 = sx(c + it.pts); c += it.pts;
        const bx = Math.min(x1, x2), bw = Math.max(2, Math.abs(x2 - x1)), up = it.pts >= 0;
        g += `<rect x="${bx}" y="${y}" width="${bw}" height="14" rx="2" fill="${up ? color : "#b02020"}"/>`;
        g += `<text x="${x0 - 6}" y="${y + 11}" text-anchor="end" font-size="10.5" fill="#1a2430" font-family="var(--sans)">${esc(shorten(it.name, 22))}</text>`;
        g += `<text x="${x2 + 5}" y="${y + 11}" font-size="10.5" fill="${up ? color : "#b02020"}" font-family="var(--sans)">${up ? "+" : ""}${it.pts}</text>`;
        y += rowH;
      });
      g += `<line x1="0" y1="${y + 1}" x2="${W}" y2="${y + 1}" stroke="#eef2f6"/>`;
      g += `<rect x="${x0}" y="${y + 5}" width="${Math.max(2, sx(total) - x0)}" height="15" rx="2" fill="#0e4a8a"/>`;
      g += `<text x="${x0 - 6}" y="${y + 16}" text-anchor="end" font-size="11.5" font-weight="700" fill="#1a2430" font-family="var(--serif)">Total</text>`;
      g += `<text x="${sx(total) + 5}" y="${y + 16}" font-size="12" font-weight="700" fill="#0e4a8a" font-family="var(--serif)">${total}</text>`;
      return `<svg viewBox="0 0 ${W} ${H}" style="width:100%" role="img" aria-label="score build-up, total ${total}">${g}</svg>`;
    }

    // Two per-horizon pies for a survival/freedom outcome (green = favourable outcome).
    _drawSurvDonuts(outs) {
      const wrap = this._panel.querySelector("#fdonuts"); if (!wrap) return;
      const m = this.data.model, compLabel = m.complement_label || "recurrence", freeLabel = m.free_label || "seizure-free";
      // donut_tone:"risk" — the outputs already ARE the risk (cloglog), not the survival, so colour and
      // word the ring accordingly. Default (surv models like Jehi) is unchanged: green, freedom-framed.
      const risk = m.donut_tone === "risk";
      wrap.innerHTML = (outs || []).map((o) => {
        const pct = Math.max(0, Math.min(100, o.pct)), cap = (o.label.split("·").pop() || o.label).trim();
        return this._donutSVG({ pct, disp: Math.round(pct) + "%", centerSub: risk ? compLabel : freeLabel, caption: cap,
          footnote: Math.round(100 - pct) + "% " + (risk ? freeLabel : compLabel), color: risk ? "#d1495b" : "#0f7a54" });
      }).join("");
    }

    _drawWaterfall(cb, link, opts) {
      const svg = this._panel.querySelector("#fwater"); if (!svg) return;
      const { base, items } = cb;
      const active = items.filter((c) => c.on);
      const pmode = !!(opts && opts.axis === "points");   // bars sized by points (nomogram) vs by risk change
      const psc = (opts && opts.ptsScale) || 1, punit = (opts && opts.ptsUnit) || "pts";
      const fmtPts = (v) => (v >= 0 ? "+" : "−") + Math.round(Math.abs(v) * psc) + " " + punit;
      const totalAdd = base + active.reduce((a, c) => a + c.contrib, 0);
      const axisMax = pmode ? Math.max(opts.axisMax || totalAdd, totalAdd, 1) : 100;
      const W = 460, rowH = 26, x0 = 168, plotW = 250, n = active.length + 2, H = 18 + n * rowH + 16;
      const sx = (v) => x0 + (Math.max(0, Math.min(axisMax, v)) / axisMax) * plotW;
      let g = `<line x1="${x0}" y1="12" x2="${x0}" y2="${H - 20}" stroke="var(--azure-line)"/>`;
      const ticks = pmode ? [0, axisMax / 4, axisMax / 2, 3 * axisMax / 4, axisMax] : [0, 25, 50, 75, 100];
      ticks.forEach((v) => { g += `<line x1="${sx(v)}" y1="12" x2="${sx(v)}" y2="${H - 26}" stroke="#f0f3f7"/><text x="${sx(v)}" y="${H - 8}" text-anchor="middle" font-size="9" fill="#98a6b5" font-family="var(--sans)">${pmode ? Math.round(v * psc) : v + "%"}</text>`; });
      const baseRisk = link(base);
      let y = 16, cur = base;
      const baseEnd = pmode ? sx(base) : sx(baseRisk);
      g += `<rect x="${x0}" y="${y}" width="${Math.max(pmode ? 0 : 1, baseEnd - x0)}" height="15" rx="2" fill="#9fb4c7"/>`;
      g += `<text x="${x0 - 8}" y="${y + 12}" text-anchor="end" font-size="10.5" fill="#5b6b7b" font-family="var(--sans)">${esc((opts && opts.baseLabel) || "Baseline risk")}</text>`;
      g += `<text x="${baseEnd + 5}" y="${y + 12}" font-size="10" fill="#5b6b7b" font-family="var(--sans)">${fmtPctD(baseRisk, this._pctDec || 0)}</text>`;
      y += rowH;
      active.forEach((c, k) => {
        if (pmode) {
          const x1 = sx(cur), x2 = sx(cur + c.contrib); cur += c.contrib;
          g += `<rect x="${x1}" y="${y}" width="${Math.max(2, x2 - x1)}" height="15" rx="2" fill="${PAL[k % PAL.length]}"/>`;
          g += `<text x="${x0 - 8}" y="${y + 12}" text-anchor="end" font-size="10.5" fill="#1a2430" font-family="var(--sans)">${esc(shorten(c.name, 22))}</text>`;
          g += `<text x="${x2 + 6}" y="${y + 12}" font-size="10.5" fill="#135ba8" font-family="var(--sans)">${c.wlabel != null ? c.wlabel : fmtPts(c.contrib)}</text>`;
        } else {
          const before = link(cur), after = link(cur + c.contrib); cur += c.contrib;
          const up = after >= before, x1 = sx(Math.min(before, after)), w = Math.max(1.5, Math.abs(after - before) / 100 * plotW);
          g += `<rect x="${x1}" y="${y}" width="${w}" height="15" rx="2" fill="${up ? PAL[k % PAL.length] : "#b02020"}"/>`;
          g += `<text x="${x0 - 8}" y="${y + 12}" text-anchor="end" font-size="10.5" fill="#1a2430" font-family="var(--sans)">${esc(shorten(c.name, 22))}</text>`;
          const wl = c.wlabel != null ? c.wlabel : ((up ? "+" : "") + (after - before).toFixed(1) + "%");
          g += `<text x="${sx(Math.max(before, after)) + 6}" y="${y + 12}" font-size="11" fill="${(c.wlabel == null && !up) ? "#b02020" : "#135ba8"}" font-family="var(--sans)">${wl}</text>`;
        }
        y += rowH;
      });
      const total = link(cur), totEnd = pmode ? sx(cur) : sx(total);
      g += `<rect x="${x0}" y="${y}" width="${Math.max(1, totEnd - x0)}" height="15" rx="2" fill="#0f7a54"/>`;
      g += `<text x="${x0 - 8}" y="${y + 12}" text-anchor="end" font-size="12" fill="#1a2430" font-weight="700" font-family="var(--serif)">Total</text>`;
      g += `<text x="${totEnd + 5}" y="${y + 12}" font-size="12" fill="#0f7a54" font-weight="700" font-family="var(--serif)">${fmtPctD(total, this._pctDec || 0)}</text>`;
      svg.setAttribute("viewBox", `0 0 ${W} ${H}`); svg.style.maxHeight = "340px"; svg.innerHTML = g;
    }

    _drawDonut(cb, link, dispFn) {
      const svg = this._panel.querySelector("#fdonut"); if (!svg) return;
      const { base, items } = cb;
      const active = items.filter((c) => c.on);
      const cx = 150, cy = 132, rad = 98, w = 34;
      const scoreTotal = base + active.reduce((a, c) => a + c.contrib, 0);
      const total = link(scoreTotal);
      const centerTxt = dispFn ? dispFn(scoreTotal) : fmtPct(total);
      const totContrib = active.reduce((a, c) => a + Math.abs(c.contrib), 0) || 1;
      // The baseline patient's own risk is a neutral wedge; only the rise above it is split
      // among the active factors. (Before, a non-zero baseline drew an empty ring at score 0.)
      const baseRisk = Math.max(0, Math.min(link(base), total));
      const fillFrac = (total - baseRisk) / 100;
      let ang = -Math.PI / 2, segs = "";
      if (baseRisk > 0) { const a2 = ang + (baseRisk / 100) * 2 * Math.PI; segs += baseRisk >= 99.99 ? `<circle cx="${cx}" cy="${cy}" r="${rad}" fill="none" stroke="#9fb4c7" stroke-width="${w}"/>` : arcPath(cx, cy, rad, ang, a2, "#9fb4c7", w); ang = a2; }
      active.forEach((c, k) => {
        const frac = (Math.abs(c.contrib) / totContrib) * fillFrac, a2 = ang + frac * 2 * Math.PI;
        segs += arcPath(cx, cy, rad, ang, a2, PAL[k % PAL.length], w); ang = a2;
      });
      const track = `<circle cx="${cx}" cy="${cy}" r="${rad}" fill="none" stroke="#eef2f6" stroke-width="${w}"/>`;
      // donut_sub — models whose outcome is GOOD (e.g. chance of a normal IQ) must not be
      // labelled "risk"; they set their own wording. Default keeps every existing model as-is.
      const sub = this.data.model.donut_sub || "predicted risk";
      // per-score confidence interval, if the model provides one on its rows
      const _rows = (this.data.model.rows) || [];
      const _row = this.data.model.score_type === "range"
        ? _rows.find((r) => scoreTotal >= (r.lo != null ? r.lo : -1e9) && scoreTotal <= (r.hi != null ? r.hi : 1e9))
        : _rows.reduce((b, r) => (Number(r.score) === scoreTotal ? r : b), null);
      const ci = _row && _row.ci ? _row.ci : "";
      svg.innerHTML = `${track}${segs}
        <text x="${cx}" y="${cy + 2}" text-anchor="middle" font-family="var(--serif)" font-size="${String(centerTxt).length > 5 ? 30 : 48}" fill="#1a2430">${esc(centerTxt)}</text>
        <text x="${cx}" y="${cy + 26}" text-anchor="middle" font-family="var(--sans)" font-size="13" fill="#5b6b7b">${esc(sub)}</text>
        ${ci ? `<text x="${cx}" y="${cy + 46}" text-anchor="middle" font-family="var(--sans)" font-size="11.5" fill="#8a97a4">95% CI ${esc(ci)}</text>` : (active.length ? "" : `<text x="${cx}" y="${cy + 50}" text-anchor="middle" font-family="var(--sans)" font-size="12" fill="#98a6b5">baseline patient</text>`)}`;
    }

    // Diverging log-odds-ratio chart (mirrors the paper's adjusted-OR forest plot):
    // each selected factor is a bar left (protective, ×<1) or right (risk, ×>1) of the
    // centre, labelled as a multiplicative effect; the combined relative risk is summarised.
    // Illustrative ABSOLUTE risk for a relative-risk model: multiply an assumed
    // baseline incidence (per 1,000/yr) by the relative risk, and show it as a
    // frequency ("about N of 1,000") + a 1,000-dot pictograph so the multiplier means something.
    _drawAbsRisk(rr) {
      const box = this._panel.querySelector("#absrisk"); if (!box) return;
      const m = this.data.model, base = Number(m.baseline_per_1000) || 1.2;
      const abs = base * rr, oneIn = abs > 0 ? Math.round(1000 / abs) : Infinity;
      const hi = Math.min(1000, Math.max(1, Math.round(abs)));
      const cols = 40, rows = 25, cell = 9, r = 2.6, pad = 2;
      let dots = "";
      for (let k = 0; k < cols * rows; k++) {
        const cx = pad + (k % cols) * cell + cell / 2, cy = pad + Math.floor(k / cols) * cell + cell / 2;
        dots += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${k < hi ? "#d1495b" : "#e6ecf2"}"/>`;
      }
      const gW = pad * 2 + cols * cell, gH = pad * 2 + rows * cell;
      const absTxt = abs < 1 ? "<1" : (abs >= 10 ? abs.toFixed(0) : abs.toFixed(1));
      const oneInTxt = isFinite(oneIn) ? oneIn.toLocaleString("en-US") : "—";
      // Top block: the numeric readouts + caveat.
      box.innerHTML = `
        <div style="display:flex;gap:20px;flex-wrap:wrap;align-items:baseline">
          <div><span style="font-family:var(--serif);font-size:34px;font-weight:800;color:#b23148">${absTxt}</span> <span style="font-size:12px;color:var(--muted)">per 1,000<br>people / year</span></div>
          <div><span style="font-family:var(--serif);font-size:23px;font-weight:700;color:#1a2430">1 in ${oneInTxt}</span> <span style="font-size:12px;color:var(--muted)">per year</span></div>
        </div>
        <div class="warn" style="margin-top:10px">${esc(m.baseline_note || "Illustrative only. The model provides a RELATIVE risk; this absolute figure assumes an average SUDEP incidence of ~1.2 per 1,000 people per year, which itself varies widely (~0.9–2.3 in community cohorts, higher in drug-resistant epilepsy). Not an individual prediction of death.")}</div>`;
      // Bottom block: the 1,000-dot pictograph, centred, below the contribution chart.
      const dotsBox = this._panel.querySelector("#absdots");
      if (dotsBox) dotsBox.innerHTML = `
        <div style="font-size:12.5px;color:#5c6b7a;margin:0 auto 10px;max-width:460px">Of <b>1,000 people</b> with this profile, roughly <b>${hi}</b> would be expected to die from SUDEP over a year — versus about <b>${base.toFixed(1)}</b> for an average person with epilepsy (red dots).</div>
        <svg viewBox="0 0 ${gW} ${gH}" style="display:block;margin:0 auto;width:100%;max-width:460px" role="img" aria-label="About ${hi} in 1,000 per year">${dots}</svg>`;
    }

    _drawLogOR(cb) {
      const svg = this._panel.querySelector("#fwater"); if (!svg) return;
      const active = cb.items.filter((c) => c.on);
      const total = active.reduce((a, c) => a + c.contrib, 0);
      const maxAbs = Math.max(0.3, ...active.map((c) => Math.abs(c.contrib)), Math.abs(total));
      const W = 470, rowH = 25, xMid = 300, half = 140, n = active.length + 1, H = 20 + n * rowH + 18;
      const sx = (v) => xMid + (Math.max(-maxAbs, Math.min(maxAbs, v)) / maxAbs) * half;
      let g = `<line x1="${xMid}" y1="10" x2="${xMid}" y2="${H - 24}" stroke="var(--azure-line)"/>`;
      [-maxAbs, 0, maxAbs].forEach((v) => { g += `<text x="${sx(v)}" y="${H - 8}" text-anchor="middle" font-size="9" fill="#98a6b5" font-family="var(--sans)">${v === 0 ? "×1" : "×" + Math.exp(v).toFixed(v > 0 ? 1 : 2)}</text>`; });
      if (!active.length) g += `<text x="${xMid}" y="34" text-anchor="middle" font-size="11" fill="#98a6b5" font-family="var(--sans)">Baseline profile — select factors to see their effect</text>`;
      let y = 16;
      active.forEach((c, k) => {
        const up = c.contrib >= 0, x1 = Math.min(sx(0), sx(c.contrib)), w = Math.max(2, Math.abs(sx(c.contrib) - sx(0)));
        g += `<rect x="${x1}" y="${y}" width="${w}" height="14" rx="2" fill="${up ? "#135ba8" : "#0f7a54"}"/>`;
        g += `<text x="6" y="${y + 11}" font-size="10" fill="#1a2430" font-family="var(--sans)">${esc(shorten(c.name, 24))}</text>`;
        g += `<text x="${up ? sx(c.contrib) + 5 : sx(c.contrib) - 5}" y="${y + 11}" text-anchor="${up ? "start" : "end"}" font-size="10" fill="${up ? "#135ba8" : "#0f7a54"}" font-family="var(--sans)">×${Math.exp(c.contrib).toFixed(2)}</text>`;
        y += rowH;
      });
      const rr = Math.exp(total);
      g += `<line x1="6" y1="${y + 1}" x2="${W - 6}" y2="${y + 1}" stroke="#eef2f6"/>`;
      g += `<text x="6" y="${y + 14}" font-size="12" font-weight="700" fill="#1a2430" font-family="var(--serif)">Combined relative risk</text>`;
      g += `<text x="${W - 6}" y="${y + 14}" text-anchor="end" font-size="13" font-weight="700" fill="#0f7a54" font-family="var(--serif)">×${rr >= 10 ? rr.toFixed(0) : rr.toFixed(2)}</text>`;
      svg.setAttribute("viewBox", `0 0 ${W} ${H}`); svg.style.maxHeight = "420px"; svg.innerHTML = g;
    }

    /* ---------------- MULTISCORE (two+ nomogram point-totals -> table lookups) ----------------
       Each predictor contributes points to one or more named totals (m.totals). Categorical
       options carry pts:{totalId:points}; sliders carry pts_<totalId> arrays indexed by value.
       Each output looks its total up in a risk table (index = round(total*2)). Used by the
       Lamberink ASM-withdrawal nomograms (recurrence 2/5yr + long-term freedom). */
    _renderMultiScore() {
      const d = this.data, m = d.model, preds = d.predictors || [];
      if (!this._msSel) this._msSel = preds.map(() => 0);
      if (!this._msSlider) this._msSlider = preds.map((p) => p.type !== "slider" ? 0
        : p.vals ? Math.max(0, p.vals.indexOf(p.default))
        : (p.default != null ? p.default : (p.min || 0)));
      let rail = "";
      preds.forEach((p, i) => {
        if (p.type === "slider") {
          // p.vals = non-uniform published steps; the slider then walks the INDEX and shows vals[i].
          const v = this._msSlider[i], mn = p.vals ? 0 : (p.min || 0), mx = p.vals ? p.vals.length - 1 : (p.max != null ? p.max : 10);
          const disp = p.vals ? p.vals[v] : v;
          // p.entry = also expose a free numeric input; typed values snap to the nearest
          // published step (for p.vals) or are clamped to [min,max] on the step grid.
          const valBox = p.entry
            ? `<span class="pill" id="ms${i}v" style="padding:2px 6px;display:inline-flex;align-items:center;gap:4px;flex:0 0 auto;white-space:nowrap"><input type="number" inputmode="decimal" class="msentry" data-si="${i}" value="${disp}" min="${p.vals ? p.vals[0] : mn}" max="${p.vals ? p.vals[p.vals.length - 1] : mx}" step="${p.vals ? "any" : (p.step || 1)}" aria-label="${attr(p.name)} value" style="width:52px;border:0;outline:0;background:rgba(255,255,255,.9);border-radius:6px;padding:2px 4px;font:inherit;color:var(--azure-deep);text-align:right">${p.unit ? `<span style="opacity:.85">${esc(p.unit)}</span>` : ""}</span>`
            : `<span class="pill" id="ms${i}v">${disp}${p.unit ? " " + esc(p.unit) : ""}</span>`;
          rail += `<div class="field"><div class="flabel" style="justify-content:space-between;gap:8px"><span style="min-width:0">${esc(p.name)}${p.assess ? ` <button class="info-dot" data-info="${attr(p.assess)}" aria-label="About ${esc(p.name)}">i</button>` : ""}</span>${valBox}</div>
            <input type="range" class="mspred" data-si="${i}" min="${mn}" max="${mx}" step="${p.vals ? 1 : (p.step || 1)}" value="${v}" style="--fill:${(v - mn) / (mx - mn) * 100}%"></div>`;
        } else {
          rail += `<div class="field"><div class="flabel"><span>${esc(p.name)}${p.assess ? ` <button class="info-dot" data-info="${attr(p.assess)}" aria-label="About ${esc(p.name)}">i</button>` : ""}</span></div>
            <div class="seg${p.layout === "stack" ? " stack" : ""}" data-pi="${i}">${(p.options || []).map((o, oi) => `<button data-oi="${oi}" class="${oi === this._msSel[i] ? "on" : ""}">${esc(o.label)}</button>`).join("")}</div></div>`;
        }
      });
      rail += `<div class="scorewrap" id="msmetrics"></div>`;
      if (m.note) rail += `<div class="warn">${esc(m.note)}</div>`;
      this._rail.innerHTML = rail;
      this._msUpdate();
      this._rail.querySelectorAll(".seg[data-pi]").forEach((seg) => seg.addEventListener("click", (e) => {
        const b = e.target.closest("button"); if (!b) return;
        this._msSel[+seg.dataset.pi] = +b.dataset.oi;
        seg.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
        this._msUpdate();
      }));
      this._rail.querySelectorAll(".mspred").forEach((sl) => sl.addEventListener("input", (e) => {
        const i = +e.target.dataset.si, mn = +e.target.min, mx = +e.target.max; this._msSlider[i] = +e.target.value;
        e.target.style.setProperty("--fill", (this._msSlider[i] - mn) / (mx - mn) * 100 + "%");
        const p = preds[i], sv = p.vals ? p.vals[this._msSlider[i]] : this._msSlider[i];
        const holder = this._rail.querySelector("#ms" + i + "v"), ei = holder && holder.querySelector("input.msentry");
        if (ei) ei.value = sv; else if (holder) holder.textContent = sv + (p.unit ? " " + p.unit : "");
        this._msUpdate();
      }));
      // Free numeric entry: snap a typed value to the nearest published step (p.vals)
      // or to the [min,max] step grid, then mirror it onto the slider.
      this._rail.querySelectorAll(".msentry").forEach((inp) => {
        const commit = (e) => {
          const i = +e.target.dataset.si, p = preds[i];
          let raw = parseFloat(e.target.value);
          if (isNaN(raw)) raw = p.vals ? p.vals[this._msSlider[i]] : this._msSlider[i];
          let idx;
          if (p.vals) {
            idx = 0; let best = Math.abs(p.vals[0] - raw);
            for (let k = 1; k < p.vals.length; k++) { const dd = Math.abs(p.vals[k] - raw); if (dd < best) { best = dd; idx = k; } }
          } else {
            const st = p.step || 1, mn = p.min || 0, mx = (p.max != null ? p.max : 10);
            idx = Math.min(mx, Math.max(mn, Math.round(raw / st) * st));
          }
          this._msSlider[i] = idx;
          const disp = p.vals ? p.vals[idx] : idx;
          e.target.value = disp;
          const sl = this._rail.querySelector('.mspred[data-si="' + i + '"]');
          if (sl) { const mn = +sl.min, mx = +sl.max; sl.value = idx; sl.style.setProperty("--fill", (idx - mn) / (mx - mn) * 100 + "%"); }
          this._msUpdate();
        };
        inp.addEventListener("change", commit);
        inp.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); commit(e); inp.blur(); } });
      });
    }

    _msUpdate() {
      const d = this.data, m = d.model, preds = d.predictors || [], tids = m.totals || [];
      const totals = {}, contribs = {};
      tids.forEach((t) => { totals[t] = 0; contribs[t] = []; });
      preds.forEach((p, i) => {
        if (p.type === "slider") {
          const v = this._msSlider[i];
          tids.forEach((t) => {
            const arr = p["pts_" + t]; if (!arr) return;
            const pts = arr[Math.max(0, Math.min(arr.length - 1, v))] || 0;
            totals[t] += pts; if (pts) contribs[t].push({ name: p.name, pts });
          });
        } else {
          const opt = (p.options || [])[this._msSel[i]] || {};
          tids.forEach((t) => { const pts = (opt.pts && opt.pts[t]) || 0; totals[t] += pts; if (pts) contribs[t].push({ name: p.name, pts }); });
        }
      });
      const rnd = m.round || 0.5;
      tids.forEach((t) => { totals[t] = Math.round(totals[t] / rnd) * rnd; });
      const lookup = (total, table) => { const idx = Math.round(total * 2); return (idx >= 0 && idx < table.length) ? table[idx] : null; };
      const outs = (m.outputs || []).map((o) => ({ label: o.label, tone: o.tone, val: lookup(totals[o.total], o.table) }));
      const fmtV = (v) => v == null ? "—" : (v + "%");
      const mroot = this._rail.querySelector("#msmetrics");
      if (mroot) mroot.innerHTML = outs.map((o, i) => `<div class="metric${i ? " sm" : ""}"><div class="k">${esc(o.label)}</div><div class="v"${o.tone === "good" ? ' style="color:var(--green)"' : (o.tone === "risk" ? ' style="color:var(--azure-deep)"' : "")}>${fmtV(o.val)}</div></div>`).join("");
      const tl = m.total_labels || {};
      // Each nomogram total gets its own boxed points-waterfall (side by side).
      const scoreBox = (t) => {
        const items = contribs[t];
        return `<div class="msbox" style="flex:1 1 260px;min-width:240px;border:1px solid var(--line);border-radius:14px;padding:14px 16px;background:#fbfdff">
          <div class="flabel" style="margin:0 0 10px">${esc(tl[t] || ("Score " + t))}<b style="margin-left:8px;color:var(--azure-deep)">${totals[t]}</b></div>
          ${items.length ? this._scoreWaterfallSVG(items, totals[t], "#2472c8") : `<div style="font-size:12.5px;color:var(--muted);padding:2px 0">No points from the current selection (score ${totals[t]}).</div>`}</div>`;
      };
      const vizInfo = m.viz_info || "Each predicted outcome is shown as a pie — the coloured slice is the chance of that outcome, the grey slice its complement. Below, each factor's points are broken down for the two nomogram scores that drive these outcomes.";
      // House-style donuts: one pie per outcome (absolute % it predicts), then the score breakdown.
      const riskWord = m.risk_word || "recurrence", freeWord = m.free_word || "seizure-free";
      const capOf = (lab) => { const mo = lab.match(/(\d+)\s*(?:-?\s*year|yr)/i); return mo ? mo[1] + " years" : lab; };
      const donut = (o) => {
        const good = o.tone === "good", color = good ? "#0f7a54" : "#d1495b";
        const sub = good ? freeWord : riskWord, v = o.val;
        let arc, disp, comp;
        if (v == null) { arc = 0; disp = "—"; comp = ""; }
        else if (typeof v === "number") { arc = v; disp = v + "%"; comp = (100 - v) + "% " + (good ? "relapse" : freeWord); }
        else if (/^<\s*\d/.test(v)) { const n = parseInt(v.replace(/\D/g, "")); arc = Math.max(4, n * 0.7); disp = v + "%"; comp = ">" + (100 - n) + "% " + (good ? "relapse" : freeWord); }
        else if (/^>\s*\d/.test(v)) { const n = parseInt(v.replace(/\D/g, "")); arc = Math.min(96, n + 3); disp = v + "%"; comp = "<" + (100 - n) + "% " + (good ? "relapse" : freeWord); }
        else { arc = 0; disp = String(v); comp = ""; }
        return this._donutSVG({ pct: arc, disp, centerSub: sub, caption: capOf(o.label), footnote: comp, color });
      };
      this._panel.innerHTML = `<div class="panelhead"><div class="flabel" style="margin:0">${esc(m.panel_title || "Predicted outcomes")} <button class="info-dot" data-info="${attr(vizInfo)}" aria-label="How to read this">i</button></div></div>
        <div style="display:flex;gap:14px;justify-content:center;flex-wrap:wrap;margin:6px 0 20px">${outs.map(donut).join("")}</div>
        <div class="flabel" style="margin:0 0 12px;padding-top:14px;border-top:1px solid var(--line)">How the scores build up</div>
        <div style="display:flex;gap:14px;flex-wrap:wrap;align-items:flex-start">${tids.map(scoreBox).join("")}</div>`;
    }

    /* ---------------- LOOKUP (combination table -> point estimates) ----------------
       Rows are {cosy:"x% (lo%-hi%)", drive?} (MESS) or {pct, lo, hi, n?} (structured).
       Optional model knobs: metric_label, result_text ("{0}"/"{1}" = the chosen options'
       `phrase`||label), chart:{rows_by, series_by, colors?, title?, info?} → dot-and-CI
       chart of every cell (_drawLookupDots). Without `drive` values the verdict compares
       the estimate with the Group 1/2 orientation cut-offs instead of a months-to-drive. */
    _renderLookup() {
      const d = this.data, m = d.model, preds = d.predictors || [], th = d.thresholds || { group1: 20, group2: 2};
      if (!this._predSel) this._predSel = preds.map(() => 0);
      const key = preds.map((p, i) => ((p.options || [])[this._predSel[i]] || {}).value).join("|");
      const row = (m.table || {})[key];
      const cosyRaw = (row && row.cosy) || "", driveRaw = (row && row.drive) || "";
      const cm = cosyRaw.match(/([\d.]+)%\s*\(([^)]*)\)/);
      const dec = m.decimals != null ? m.decimals : 1, fx = (x) => (+x).toFixed(dec);
      const cosyPct = row && row.pct != null ? fx(row.pct) : cm ? cm[1] : (cosyRaw.match(/([\d.]+)%/) || [])[1];
      const cosyCI = row && row.lo != null && row.hi != null ? `${fx(row.lo)}–${fx(row.hi)}` : cm ? cm[2].replace(/%/g, "").replace(/\s*-\s*/, "–") : "";
      const driveOk = driveRaw && driveRaw.toLowerCase() !== "nan";
      const hasDrive = Object.values(m.table || {}).some((r) => r && r.drive != null);
      const monthsLabel = ((preds[0].options || [])[this._predSel[0]] || {}).label || "";
      const optPhrase = (i) => { const o = ((preds[i] || {}).options || [])[this._predSel[i]] || {}; return o.phrase || o.label || ""; };
      const sub = m.result_text
        ? esc(m.result_text).replace(/\{(\d+)\}/g, (_, i) => `<b>${esc(optPhrase(+i))}</b>`)
        : `Estimated chance of a further seizure within 12 months, given the patient has been seizure-free for <b>${esc(monthsLabel)}</b> after a first seizure.`;
      const v = cosyPct != null ? +cosyPct : null;
      const cutRow = (lab, col, cut, what) => `<div class="vrow"><span class="lab"><i style="background:${col}"></i><span class="lt"><b>${lab}</b><span class="t">${what} &middot; COSY &lt; ${cut}%</span></span></span><span class="val" style="color:${col}">${v == null ? "—" : v < cut ? "below" : "above"}</span></div>`;
      const verdict = hasDrive ? `
          <div class="vhead">Driving orientation &middot; seizure-free interval <button class="info-dot" data-info="${attr(COSY_INFO)}" aria-label="About COSY and the orientation cut-offs">i</button></div>
          <div class="vrow"><span class="lab"><i style="background:var(--amber-deep)"></i><span class="lt"><b>Group 1</b><span class="t">private &middot; annual risk &lt; ${th.group1}%</span></span></span><span class="val" style="color:var(--amber-deep)">${driveOk ? "after ~" + esc(driveRaw) + " mo" : "not reached"}</span></div>
          <div class="vnote">${th.group1}% is an orientation cut-off used in some jurisdictions — not an established limit. COSY at long seizure-free intervals rests on few patients and can be unstable; weigh it against the absolute numbers. Local laws and guidelines apply.</div>` : `
          <div class="vhead">Driving orientation &middot; this estimate vs the cut-offs <button class="info-dot" data-info="${attr(COSY_INFO)}" aria-label="About COSY and the orientation cut-offs">i</button></div>
          ${cutRow("Group 1", "var(--amber-deep)", th.group1, "private")}
          ${cutRow("Group 2", "var(--red)", th.group2, "commercial")}
          <div class="vnote">${th.group1}% and ${th.group2}% are orientation cut-offs used in some jurisdictions — not established limits, and not a fitness-to-drive decision. Local laws and guidelines apply.</div>`;
      const ch = m.chart;
      let rail = "";
      preds.forEach((p, i) => { rail += this._predField(p, i); });
      rail += `<div class="scorewrap"><div class="metric"><div class="k">${esc(m.metric_label || "COSY")}</div><div class="v" style="color:var(--amber-deep)">${cosyPct != null ? cosyPct + "%" : "—"}</div>${!hasDrive && cosyCI ? `<div class="cisub">95% CI ${esc(cosyCI)}%</div>` : ""}</div>
        ${hasDrive ? `<div class="metric sm"><div class="k">Fit to drive (Group 1)</div><div class="v" style="font-size:19px">${driveOk ? "~" + driveRaw + " mo" : "—"}</div></div>` : ""}</div>`;
      if (m.note) rail += `<div class="warn">${esc(m.note)}</div>`;
      this._rail.innerHTML = rail;
      this._panel.innerHTML = `<div class="panelhead"><div class="flabel" style="margin:0">${esc(m.panel_title || "Result")} <button class="info-dot" data-info="${attr(COSY_INFO)}" aria-label="About COSY">i</button></div></div>
        ${row ? `<div class="lookbig"><span class="lkpct">${cosyPct}%</span>${cosyCI ? `<span class="lkci">95% CI ${esc(cosyCI)}%</span>` : ""}</div>
        <p class="lksub">${sub}</p>
        ${ch ? `<div class="flabel" style="margin:20px 0 6px;padding-top:14px;border-top:1px solid var(--line)">${esc(ch.title || "All groups")}${ch.info ? ` <button class="info-dot" data-info="${attr(ch.info)}" aria-label="How to read this chart">i</button>` : ""}</div>
        <div class="plotwrap"><svg class="plot" id="lkplot" role="img" aria-label="${esc(ch.title || "Estimate for every group, with 95% CI")}"></svg></div>` : ""}
        <div class="verdict" style="margin-top:22px">${verdict}
        </div>` : `<p class="lksub">Data are not available for this exact combination of factors.</p>`}`;
      if (row && ch) this._drawLookupDots(ch, th);
      this._rail.querySelectorAll(".seg[data-pi]").forEach((seg) => seg.addEventListener("click", (e) => {
        const b = e.target.closest("button"); if (!b) return; this._predSel[+seg.dataset.pi] = +b.dataset.oi; this._renderLookup();
      }));
    }

    /* every lookup cell as a dot + 95% CI whisker, grouped by one predictor and coloured by
       another (other predictors held at the current choice); dashed Group 1/2 cut-offs;
       the selected cell is highlighted and any row is clickable. */
    _drawLookupDots(ch, th) {
      const svg = this._panel.querySelector("#lkplot"); if (!svg) return;
      const d = this.data, m = d.model, preds = d.predictors || [];
      const rb = ch.rows_by || 0, sb = ch.series_by != null ? ch.series_by : 1;
      const groups = (preds[rb] || {}).options || [], series = (preds[sb] || {}).options || [];
      const cols = ch.colors || ["#0f7a54", "#e0912b", "#d1495b", "#135ba8", "#7b52c9"];
      const est = (r) => {
        if (!r) return null;
        if (r.pct != null) return { p: +r.pct, lo: r.lo != null ? +r.lo : null, hi: r.hi != null ? +r.hi : null };
        const mm = String(r.cosy || "").match(/([\d.]+)%\s*\(\s*([\d.]+)%?\s*-\s*([\d.]+)%?\s*\)/);
        return mm ? { p: +mm[1], lo: +mm[2], hi: +mm[3] } : null;
      };
      const dec = m.decimals != null ? m.decimals : 1, pf = (v) => (+v).toFixed(dec) + "%";
      // viewBox = the rendered width, so text draws at true size on any screen (floor 400: below that it scales down)
      const W = Math.max(400, Math.round(svg.getBoundingClientRect().width) || 680), pL = 18, pR = 18, plotW = W - pL - pR, top = 34, gH = 26, rowH = 46, axisH = 24;
      const axMax = ch.axis_max || 100;
      const sx = (v) => pL + Math.min(Math.max(v, 0), axMax) / axMax * plotW;
      const H = top + groups.length * (gH + series.length * rowH) + axisH;
      const bot = H - axisH;
      let g = "";
      for (let t = 0; t <= axMax; t += axMax > 50 ? 20 : 10) g += `<line x1="${sx(t)}" y1="${top - 4}" x2="${sx(t)}" y2="${bot}" stroke="#f4f7fa"/><text x="${sx(t)}" y="${bot + 16}" text-anchor="middle" font-size="10" fill="#98a6b5">${t}%</text>`;
      // cut-offs: labelled at the top, then drawn only across each row's track (never through the labels)
      // (the higher cut-off is labelled on the lower line, so the lower cut-off's line never crosses its label)
      const cuts = [[th.group1, "#b26a06", 1], [th.group2, "#b02020", 2]].filter(([c]) => c != null && c <= axMax);
      const cutSeg = (y1, y2) => cuts.map(([c, col]) => `<line x1="${sx(c)}" y1="${y1}" x2="${sx(c)}" y2="${y2}" stroke="${col}" stroke-dasharray="3 3" stroke-width="1.2"/>`).join("");
      cuts.forEach(([c, col, grp], k) => {
        g += `<text x="${sx(c) + 4}" y="${top - 10 - k * 13}" font-size="10" fill="${col}">Group ${grp} cut-off ${c}%</text>`;
        g += `<line x1="${sx(c)}" y1="${top - 18 - k * 13}" x2="${sx(c)}" y2="${top - 2}" stroke="${col}" stroke-dasharray="3 3" stroke-width="1.2"/>`;
      });
      let y = top;
      groups.forEach((go, gi) => {
        g += `<text x="${pL}" y="${y + 16}" font-size="12.5" font-weight="700" fill="#0e1c2b">${esc(go.label)}</text>`;
        y += gH;
        series.forEach((so, si) => {
          const sel = this._predSel.slice(); sel[rb] = gi; sel[sb] = si;
          const k = preds.map((p, i) => ((p.options || [])[sel[i]] || {}).value).join("|");
          const e = est((m.table || {})[k]);
          const on = sel.every((v, i) => v === this._predSel[i]);
          const col = cols[si % cols.length], ty = y + 28;
          if (on) g += `<rect x="0" y="${y - 2}" width="${W}" height="${rowH - 4}" rx="8" fill="var(--azure-wash)" opacity="0.6"/><rect x="0" y="${y}" width="3" height="${rowH - 8}" rx="1.5" fill="#1f83e6"/>`;
          g += `<text x="${pL}" y="${y + 12}" font-size="12" fill="${on ? "#0e1c2b" : "#5c6b7a"}" font-weight="${on ? 650 : 400}">${esc(so.short || so.label)}</text>`;
          g += `<text x="${W - pR}" y="${y + 12}" text-anchor="end" font-size="12" fill="${on ? "#0e1c2b" : "#5c6b7a"}" font-weight="${on ? 700 : 500}" font-variant-numeric="tabular-nums">${e ? pf(e.p) + (e.lo != null ? ` (${pf(e.lo)}–${pf(e.hi)})` : "") : "—"}</text>`;
          g += `<line x1="${pL}" x2="${pL + plotW}" y1="${ty}" y2="${ty}" stroke="#eef2f6" stroke-width="2"/>` + cutSeg(ty - 10, ty + 10);
          if (e && e.lo != null) g += `<line x1="${sx(e.lo)}" x2="${sx(e.hi)}" y1="${ty}" y2="${ty}" stroke="${col}" stroke-opacity="${on ? 0.55 : 0.3}" stroke-width="7" stroke-linecap="round"/>`;
          if (e) g += `<circle cx="${sx(e.p)}" cy="${ty}" r="${on ? 7 : 5.5}" fill="${col}" fill-opacity="${on ? 1 : 0.75}" stroke="#fff" stroke-width="1.5"/>`;
          g += `<rect x="0" y="${y - 2}" width="${W}" height="${rowH - 4}" fill="transparent" style="cursor:pointer" data-g="${gi}" data-s="${si}"><title>${esc(go.label)} · ${esc(so.label)}</title></rect>`;
          y += rowH;
        });
      });
      svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
      svg.innerHTML = g;
      svg.querySelectorAll("rect[data-g]").forEach((r) => r.addEventListener("click", () => {
        this._predSel[rb] = +r.dataset.g; this._predSel[sb] = +r.dataset.s; this._renderLookup();
      }));
    }

    /* additive-risk donut + contribution waterfall (nomograms) */
    _short(n, m) { return (n || "").length > m ? n.slice(0, m - 1) + "…" : n; }
    _contribViz(active, steps, baselineRisk, totalRisk, subtitle) {
      const PAL = ["#1f83e6", "#e0912b", "#0f9d6b", "#b02020", "#7b52c9", "#2aa7b8", "#c94f8e", "#5b7b3a", "#d06a1f"];
      const cx = 110, cy = 110, rad = 66, sw = 27;
      const totMag = active.reduce((a, c) => a + Math.abs(c.mag), 0) || 1;
      const fill = Math.max(0, Math.min(1, totalRisk / 100));
      const arc = (a1, a2, col) => { const x1 = cx + rad * Math.cos(a1), y1 = cy + rad * Math.sin(a1), x2 = cx + rad * Math.cos(a2), y2 = cy + rad * Math.sin(a2); const lg = (a2 - a1) > Math.PI ? 1 : 0; return `<path d="M ${x1} ${y1} A ${rad} ${rad} 0 ${lg} 1 ${x2} ${y2}" fill="none" stroke="${col}" stroke-width="${sw}"/>`; };
      let ang = -Math.PI / 2, segs = "";
      active.forEach((c, k) => { const frac = (Math.abs(c.mag) / totMag) * fill; if (frac <= 0) return; const a2 = ang + Math.min(frac, 0.9999) * 2 * Math.PI; segs += arc(ang, a2, PAL[k % PAL.length]); ang = a2; });
      const donut = `<svg viewBox="0 0 220 220" width="206" height="206"><circle cx="${cx}" cy="${cy}" r="${rad}" fill="none" stroke="#eef2f6" stroke-width="${sw}"/>${segs}<text x="${cx}" y="${cy - 1}" text-anchor="middle" style="font-family:ui-serif,Georgia,serif" font-size="37" fill="#0e1c2b">${fmtPct(totalRisk)}</text><text x="${cx}" y="${cy + 21}" text-anchor="middle" font-size="11.5" fill="#5c6b7a">risk${subtitle ? " " + esc(subtitle) : ""}</text></svg>`;
      const leg = active.length ? active.map((c, k) => `<span><i style="background:${PAL[k % PAL.length]}"></i>${esc(c.name)} (+${c.lab != null ? c.lab : c.mag})</span>`).join("") : `<span style="color:#8a97a4">Baseline &mdash; no risk factors selected</span>`;
      const rows = [{ name: "Baseline", to: baselineRisk, base: true }].concat(steps.map(s => ({ name: s.name, from: s.from, to: s.to }))).concat([{ name: "Total", to: totalRisk, total: true }]);
      const W = 560, rowH = 30, lx = 170, plotW = W - lx - 48, top = 10;
      const H = top + rows.length * rowH + 20;
      const maxV = 100;
      const sx = v => lx + (Math.max(0, Math.min(v, maxV)) / maxV) * plotW;
      let g = "";
      [0, 25, 50, 75, 100].forEach(v => { g += `<line x1="${sx(v)}" y1="${top}" x2="${sx(v)}" y2="${H - 18}" stroke="#f0f3f7"/><text x="${sx(v)}" y="${H - 5}" text-anchor="middle" font-size="10" fill="#98a6b5">${v}%</text>`; });
      g += `<line x1="${lx}" y1="${top}" x2="${lx}" y2="${H - 18}" stroke="#e6ecf2"/>`;
      rows.forEach((r, i) => {
        const y = top + 5 + i * rowH;
        const col = r.base ? "#9fb4c7" : r.total ? "#0f9d6b" : "#1f83e6";
        const x1 = (r.base || r.total) ? sx(0) : sx(r.from), x2 = sx(r.to);
        g += `<rect x="${Math.min(x1, x2)}" y="${y}" width="${Math.max(2, Math.abs(x2 - x1))}" height="17" rx="3" fill="${col}"/>`;
        g += `<text x="${lx - 8}" y="${y + 13}" text-anchor="end" font-size="12" fill="${r.base ? "#5c6b7a" : "#0e1c2b"}"${r.total ? ' style="font-family:ui-serif,Georgia,serif" font-weight="700"' : ""}>${esc(this._short(r.name, 24))}</text>`;
        const lbl = (r.base || r.total) ? fmtPct(r.to) : "+" + fmtPct(r.to - r.from);
        g += `<text x="${x2 + 6}" y="${y + 13}" font-size="11.5" fill="${r.total ? "#0f9d6b" : r.base ? "#5c6b7a" : "#135ba8"}"${r.total ? ' font-weight="700"' : ""} font-variant-numeric="tabular-nums">${lbl}</text>`;
      });
      const water = `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Contribution waterfall">${g}</svg>`;
      const dq = this._panel.querySelector("#viz-donut"); if (dq) dq.innerHTML = donut;
      const lq = this._panel.querySelector("#viz-dleg"); if (lq) lq.innerHTML = leg;
      const wq = this._panel.querySelector("#viz-water"); if (wq) wq.innerHTML = water;
    }

    _drawBars(rows, active) {
      const { W, pL, pR } = GEO; const rowH = 44, top = 14; let g = "";
      const bw = W - pL - pR;
      rows.forEach((r, i) => {
        const y = top + i * rowH; const on = r === active; const pct = r.pct != null ? r.pct : 0;
        g += `<text x="${pL - 8}" y="${y + 16}" text-anchor="end" font-size="13.5" fill="${on ? "#0e1c2b" : "#5c6b7a"}" font-weight="${on ? 600 : 400}">${esc(r.label)}</text>`;
        g += `<rect x="${pL}" y="${y + 5}" width="${bw}" height="16" rx="4" fill="#f1f5f9"/>`;
        g += `<rect x="${pL}" y="${y + 5}" width="${Math.max(2, bw * Math.min(pct, 100) / 100)}" height="16" rx="4" fill="${on ? "#1f83e6" : "#cfe4fb"}"/>`;
        g += `<text x="${pL + bw}" y="${y + 17}" text-anchor="end" font-size="12" fill="${on ? "#135ba8" : "#8a97a4"}" font-weight="600" font-variant-numeric="tabular-nums">${r.pct != null ? fmtPct(r.pct) : "—"}</text>`;
      });
      this._panel.querySelector("#plot").innerHTML = g;
    }

    /* ---------------- MARKERS (independent risk markers, NOT a combined model) ---------------- */
    _renderMarkers() {
      const d = this.data, m = d.model, markers = m.markers || [];
      if (!this._mkSel) this._mkSel = markers.map(() => 0);
      const withI = markers.map((mk, i) => ({ ...mk, _i: i }));
      const toggle = (o) => `<div class="field"><div class="flabel"><span>${esc(o.name)}</span>${o.info ? `<button class="info-dot" data-info="${attr(o.info)}" aria-label="About ${esc(o.name)}">i</button>` : ""}</div>
        <div class="seg" data-mi="${o._i}"><button data-v="0" class="${this._mkSel[o._i] === 0 ? "on" : ""}">No</button><button data-v="1" class="${this._mkSel[o._i] === 1 ? "on" : ""}">Yes</button></div></div>`;
      const routine = withI.filter((x) => !x.emu), emu = withI.filter((x) => x.emu);
      let rail = "";
      if (routine.length) rail += `<div class="mkhdr">Routinely available</div>` + routine.map(toggle).join("");
      if (emu.length) rail += `<div class="mkhdr">Requires video-EEG + cardiorespiratory monitoring</div>` + emu.map(toggle).join("");
      if (m.note) rail += `<div class="warn">${esc(m.note)}</div>`;
      this._rail.innerHTML = rail;
      const vinfo = m.viz_info || "Each row shows the risk observed in patients who HAD that single marker (filled dot, with its 95% CI) versus those who did NOT (hollow dot) — an independent association from one cohort, read one marker at a time. The dashed red line is the overall cohort risk. The rows are NOT added or multiplied together; there is no combined score.";
      this._panel.innerHTML = `<div class="panelhead"><div class="flabel" style="margin:0">${esc(m.panel_title || "Associated risk, one marker at a time")} <button class="info-dot" data-info="${attr(vinfo)}" aria-label="How to read this chart">i</button></div>
          <div class="legend"><span><i style="width:9px;height:9px;border-radius:50%;background:#1f83e6;display:inline-block"></i>if present</span><span><i style="width:9px;height:9px;border-radius:50%;background:#fff;border:1.5px solid #7c8a98;display:inline-block"></i>if absent</span><span><i style="width:14px;height:0;border-top:1.6px dashed #b02020;display:inline-block"></i>cohort</span></div></div>
        <div id="mkreadout" style="margin:2px 0 16px"></div>
        <div class="plotwrap"><svg class="plot" id="mkplot" role="img" aria-label="Risk by marker"></svg></div>
        <div class="warn" style="margin-top:14px">${esc(m.disclaimer || "These are independent (marginal) associations from a single cohort — not a validated individual predictor. Do not combine markers into one number.")}</div>`;
      this._markersUpdate();
      this._rail.querySelectorAll(".seg[data-mi]").forEach((seg) => seg.addEventListener("click", (e) => {
        const b = e.target.closest("button"); if (!b) return; const i = +seg.dataset.mi;
        this._mkSel[i] = +b.dataset.v;
        seg.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
        this._markersUpdate();
      }));
    }
    _markersUpdate() {
      const m = this.data.model, markers = m.markers || [];
      const pf = (v) => v == null ? "—" : (Math.round(v * 10) / 10) + "%";
      const ro = this._panel.querySelector("#mkreadout");
      if (ro) {
        const base = m.baseline || {};
        const on = markers.map((mk, i) => ({ mk, i })).filter((x) => this._mkSel[x.i] === 1);
        const tags = (mk) => (mk.emu ? ` <span class="code" title="Requires in-hospital monitoring">EMU</span>` : "") + (mk.nonsig ? ` <span class="code" style="background:#fbeaea;color:#b02020">n.s.</span>` : "");
        let html = `<div class="reccard" style="border-color:var(--azure-line);color:var(--ink);text-align:left">
          <div style="display:flex;justify-content:space-between;align-items:baseline;gap:14px"><span style="font-weight:600;color:var(--muted);font-size:13px">${esc(base.label || "Overall cohort")} · ${esc(m.outcome_label || "risk")} at ${esc(m.horizon || "")}</span><span style="font-family:var(--serif);font-size:22px;color:var(--ink)">${pf(base.risk)}</span></div>`;
        if (on.length) {
          html += on.map((x) => {
            const pr = x.mk.present || {}, ab = x.mk.absent || null;
            const dpp = (ab && ab.risk != null && pr.risk != null) ? (pr.risk - ab.risk) : null;
            const sub = `${ab && ab.risk != null ? "vs " + pf(ab.risk) + " if absent" : ""}${dpp != null ? " · Δ " + (dpp >= 0 ? "+" : "") + (Math.round(dpp * 10) / 10) + " pp" : ""}${x.mk.hr ? " · adj. HR " + esc(x.mk.hr) : ""}`;
            return `<div style="display:flex;justify-content:space-between;align-items:baseline;gap:14px;padding-top:9px;margin-top:9px;border-top:1px solid var(--line-soft)">
              <span style="font-size:13.5px">${esc(x.mk.name)}${tags(x.mk)}</span>
              <span style="white-space:nowrap;text-align:right"><b style="color:var(--azure-deep);font-size:17px;font-family:var(--serif)">${pf(pr.risk)}</b><br><span style="color:var(--muted);font-size:11.5px">${sub}</span></span></div>`;
          }).join("");
        } else {
          html += `<div style="color:var(--muted);font-size:13px;padding-top:9px;margin-top:9px;border-top:1px solid var(--line-soft)">Toggle a marker on the left to see its associated 5-year SUDEP risk. Read one marker at a time — the risks are <b>not</b> added together.</div>`;
        }
        html += `</div>`;
        ro.innerHTML = html;
      }
      this._drawMarkerBars();
    }
    // Forest / dumbbell chart: for each marker, risk-if-present (filled dot + 95% CI) vs
    // risk-if-absent (hollow dot), against the cohort baseline. CIs clamped inside the plot.
    _drawMarkerBars() {
      const m = this.data.model, markers = m.markers || [];
      const svg = this._panel.querySelector("#mkplot"); if (!svg) return;
      const pf = (v) => (v == null ? 0 : Math.round(v * 10) / 10) + "%";
      const W = 680, pL = 18, pR = 18, rowH = 78, top = 30, axisH = 22, plotW = W - pL - pR;
      const hiVals = markers.map((k) => (k.present && k.present.hi) || (k.present && k.present.risk) || 0);
      const axMax = m.axis_max || Math.max(5, Math.ceil(Math.max(...hiVals, (m.baseline && m.baseline.hi) || 0) / 5) * 5);
      const sx = (v) => pL + Math.min(Math.max(v, 0), axMax) / axMax * plotW;
      const rowsTop = top, rowsBot = top + markers.length * rowH, H = rowsBot + axisH;
      let g = "";
      // faint vertical gridlines + x-axis ticks (bottom)
      const step = axMax > 20 ? 5 : (axMax > 10 ? 5 : 2);
      for (let t = 0; t <= axMax; t += step) { g += `<line x1="${sx(t)}" y1="${rowsTop - 6}" x2="${sx(t)}" y2="${rowsBot - 12}" stroke="#f4f7fa"/><text x="${sx(t)}" y="${rowsBot + 12}" text-anchor="middle" font-size="10" fill="#98a6b5">${t}%</text>`; }
      // cohort baseline dashed line + label (top margin, avoids axis labels)
      if (m.baseline && m.baseline.risk != null) {
        const bx = sx(m.baseline.risk);
        g += `<line x1="${bx}" y1="${rowsTop - 6}" x2="${bx}" y2="${rowsBot - 12}" stroke="#b02020" stroke-dasharray="4 3" stroke-width="1.2"/>`;
        g += `<text x="${Math.min(bx, W - 60)}" y="${rowsTop - 12}" text-anchor="middle" font-size="10" fill="#b02020">${esc(m.baseline.label || "cohort")} ${pf(m.baseline.risk)}</text>`;
      }
      markers.forEach((mk, i) => {
        const y = top + i * rowH, on = this._mkSel[i] === 1;
        const pr = mk.present || {}, ab = mk.absent || null, ty = y + 30;
        if (on) { g += `<rect x="0" y="${y - 6}" width="${W}" height="${rowH - 10}" rx="9" fill="var(--azure-wash)" opacity="0.55"/>`; g += `<rect x="0" y="${y - 4}" width="3" height="${rowH - 14}" rx="1.5" fill="#1f83e6"/>`; }
        // name (left) + HR (right) on the top line
        g += `<text x="${pL}" y="${y + 10}" font-size="12.5" fill="#0e1c2b" font-weight="${on ? 700 : 600}">${esc(shorten(mk.name, 50))}</text>`;
        let tags = ""; if (mk.emu) tags += " EMU"; if (mk.nonsig) tags += " · n.s.";
        if (mk.hr) g += `<text x="${W - pR}" y="${y + 10}" text-anchor="end" font-size="11" fill="#5c6b7a">adj. HR ${esc(mk.hr)}${esc(tags)}</text>`;
        else if (tags) g += `<text x="${W - pR}" y="${y + 10}" text-anchor="end" font-size="11" fill="#8a97a4">${esc(tags.replace(/^ · /, ""))}</text>`;
        // dumbbell track
        g += `<line x1="${pL}" x2="${pL + plotW}" y1="${ty}" y2="${ty}" stroke="#eef2f6" stroke-width="2"/>`;
        // 95% CI band for the present estimate (clamped inside plot)
        if (pr.lo != null && pr.hi != null) g += `<line x1="${sx(pr.lo)}" x2="${sx(pr.hi)}" y1="${ty}" y2="${ty}" stroke="${on ? "#9cc3ef" : "#dcebfb"}" stroke-width="7" stroke-linecap="round"/>`;
        // dumbbell connector + absent (hollow) dot
        if (ab && ab.risk != null) {
          g += `<line x1="${sx(ab.risk)}" x2="${sx(pr.risk)}" y1="${ty}" y2="${ty}" stroke="${on ? "#1f83e6" : "#c4d8ee"}" stroke-width="1.5" stroke-dasharray="2 2"/>`;
          g += `<circle cx="${sx(ab.risk)}" cy="${ty}" r="5" fill="#fff" stroke="#7c8a98" stroke-width="1.5"/>`;
        }
        // present (filled) dot
        g += `<circle cx="${sx(pr.risk)}" cy="${ty}" r="6.5" fill="${on ? "#135ba8" : "#1f83e6"}"/>`;
        // numbers line (own line, never overlaps the plot)
        const dpp = (ab && ab.risk != null && pr.risk != null) ? (pr.risk - ab.risk) : null;
        let num = `Present ${pf(pr.risk)}${pr.lo != null ? ` (95% CI ${pf(pr.lo)}–${pf(pr.hi)})` : ""}`;
        if (ab && ab.risk != null) num += `   ·   Absent ${pf(ab.risk)}`;
        if (dpp != null) num += `   ·   Δ ${dpp >= 0 ? "+" : ""}${Math.round(dpp * 10) / 10} pp`;
        g += `<text x="${pL}" y="${y + 54}" font-size="11" fill="#5c6b7a" font-variant-numeric="tabular-nums">${esc(num)}</text>`;
      });
      svg.setAttribute("viewBox", `0 0 ${W} ${H}`); svg.style.maxHeight = (H + 40) + "px"; svg.innerHTML = g;
    }

    /* ---------------- shared ---------------- */
    _scoreFromSel() {
      return (this.data.predictors || []).reduce((a, p, i) => a + Number(((p.options || [])[this._predSel[i]] || {}).points || 0), 0);
    }
    _predField(p, i) {
      if (!this._predSel) this._predSel = (this.data.predictors || []).map(() => 0);
      const info = p.assess || p.info || "";
      const opts = (p.options || []).map((o, oi) => `<button data-oi="${oi}" class="${oi === this._predSel[i] ? "on" : ""}">${esc(o.label)}</button>`).join("");
      const segCls = "seg" + (p.layout === "stack" ? " stack" : "");
      return `<div class="field"><div class="flabel">${p.abbrev ? `<span class="code">${esc(p.abbrev)}</span>` : ""}${esc(p.name)}${info ? `<button class="info-dot" data-info="${attr(info)}" aria-label="About ${esc(p.name)}">i</button>` : ""}</div><div class="${segCls}" data-pi="${i}">${opts}</div></div>`;
    }

    _footHTML() {
      // The figure-digitized "unreviewed / not cleared" banner is intentionally not rendered:
      // the site owner reviews each calculator before use, and the standing disclaimer below applies.
      // (provenance.review_status is still tracked internally and surfaced by the QA gate.)
      return `<div class="disclaimer">${DISCLAIMER_INNER}</div>`;
    }

    _bindChrome(root, back) {
      const pop = root.querySelector("#pop");
      const showPop = (el) => {
        const t = el.getAttribute("data-info"); if (!t) return;
        pop.textContent = t; pop.classList.add("show");
        const r = el.getBoundingClientRect(), pw = pop.offsetWidth || 260, ph = pop.offsetHeight || 60, dotC = r.left + r.width / 2;
        const left = Math.max(8, Math.min(dotC - pw / 2, window.innerWidth - pw - 8));
        const below = (r.top - 9 - ph) < 8;   // not enough room above → flip under the dot
        pop.classList.toggle("below", below);
        pop.style.left = left + "px";
        pop.style.top = (below ? r.bottom + 9 : r.top - 9) + "px";
        pop.style.setProperty("--arrow", Math.max(12, Math.min(dotC - left, pw - 12)) + "px");
      };
      const hidePop = () => pop.classList.remove("show");
      root.addEventListener("mouseover", (e) => { const dd = e.target.closest && e.target.closest(".info-dot"); if (dd) showPop(dd); });
      root.addEventListener("mouseout", (e) => { if (e.target.closest && e.target.closest(".info-dot")) hidePop(); });
      root.addEventListener("click", (e) => { const dd = e.target.closest && e.target.closest(".info-dot"); if (dd) { e.preventDefault(); (pop.classList.contains("show") && pop.textContent === dd.getAttribute("data-info")) ? hidePop() : showPop(dd); } });
      const modal = root.querySelector("#modal");
      root.querySelector("#btn-info").onclick = () => { root.querySelector("#mcontent").innerHTML = this._modalHTML(); modal.classList.add("open"); };
      root.querySelector("#mclose").onclick = () => modal.classList.remove("open");
      modal.addEventListener("click", (e) => { if (e.target === modal) modal.classList.remove("open"); });
      const tabs = root.querySelector("#viewtabs");
      const ext = this.hasAttribute("external-classic");   // page supplies the real CFF form; hide the internal placeholder
      if (tabs) tabs.addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return; tabs.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b)); const cl = b.dataset.view === "classic"; root.querySelector("#grid").style.display = cl ? "none" : "grid"; root.querySelector("#classicview").style.display = (cl && !ext) ? "flex" : "none"; const bi2 = root.querySelector("#belowinfo"); if (bi2 && bi2.dataset.has) bi2.style.display = cl ? "none" : "block"; const ctId = this.getAttribute("classic-target"); const ct = ctId ? document.getElementById(ctId) : null; if (ct) { ct.style.display = cl ? "block" : "none"; const foot = root.querySelector("#foot"); let ed = document.getElementById("rc-ext-disc-" + ctId); if (cl) { if (foot) foot.style.display = "none"; if (!ed) { ed = document.createElement("div"); ed.id = "rc-ext-disc-" + ctId; ed.style.cssText = "max-width:1180px;margin:18px auto 28px;padding:15px 18px;background:#eef6fe;border:1px solid #cfe4fb;border-radius:12px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:12.5px;line-height:1.65;color:#5c6b7a"; ed.innerHTML = `<b style="color:#135ba8;display:block;margin-bottom:6px;font-size:14px;font-family:ui-serif,Georgia,serif">Disclaimer</b><p style="margin:0 0 7px">${DISCLAIMER_BODY}</p><p style="margin:0;color:#8a97a4">&copy; 2025, SeLECT consortium &middot; <a href="mailto:select@usz.ch" style="color:#135ba8;font-weight:600;text-decoration:none">select@usz.ch</a></p>`; ct.parentNode.insertBefore(ed, ct.nextSibling); } ed.style.display = "block"; } else { if (foot) foot.style.display = ""; if (ed) ed.style.display = "none"; } } this.dispatchEvent(new CustomEvent("riskcalc:view", { bubbles: true, detail: { view: cl ? "classic" : "new" } })); });
      const bb = root.querySelector("#back");
      if (bb) bb.onclick = () => { if (back) location.href = back; else history.back(); };
    }

    _belowHTML() {
      const m = this.data.meta || {};
      const body = m.cff_info
        ? `<div class="cffinfo">${m.cff_info.replace(/<script[\s\S]*?<\/script>/gi, "")}</div>`
        : (m.clinical_utility ? `<div class="cffinfo"><p>${esc(m.clinical_utility)}</p></div>` : "");
      if (!body) return "";
      return `<details><summary>About this score &amp; how it's calculated</summary>${body}</details>`;
    }

    _modalHTML() {
      const m = this.data.meta || {}, th = this.data.thresholds || {};
      const isCurve = this.data.kind === "curve";
      return `<h2>${esc(m.title || this.data.id)}</h2><p class="msub">${citation(m)}</p><div class="mbody">
        ${m.cff_info ? `<div class="cffinfo">${m.cff_info.replace(/<script[\s\S]*?<\/script>/gi, "")}</div>` : (m.clinical_utility ? `<h3>What it predicts</h3><p>${esc(m.clinical_utility)}</p>` : (m.outcome ? `<h3>Outcome</h3><p>${esc(m.outcome)}</p>` : ""))}
        ${isCurve ? `<h3>COSY &amp; driving orientation</h3><p>COSY(t) = 100·(1 − S(t+${this.data.model.horizon_months || H})/S(t)) is the chance of occurrence of a seizure in the next year, given t months seizure-free. The ${th.group1 || 20}% (Group 1, private) and ${th.group2 || 2}% (Group 2, commercial) marks are cut-offs used in some jurisdictions (e.g. EU 2009/113/EC) as orientation for driving after a seizure — not universally established. Local laws and guidelines apply.</p>` : ""}
        ${m.doi || m.pmid ? `<h3>Source</h3><p>${m.doi ? `<a href="https://doi.org/${esc(m.doi)}" target="_blank" rel="noopener">doi:${esc(m.doi)}</a>` : ""}${m.doi && m.pmid ? " &middot; " : ""}${m.pmid ? `<a href="https://pubmed.ncbi.nlm.nih.gov/${esc(m.pmid)}/" target="_blank" rel="noopener">PMID ${esc(m.pmid)}</a>` : ""}</p>` : ""}
        <div class="disc">For demonstration and research only. These implementations may contain errors and must not guide clinical or driving decisions.</div></div>`;
    }
  }

  /* helpers */
  const PAL = ["#1f83e6", "#e0912b", "#0f7a54", "#b02020", "#7b52c9", "#2aa7b8", "#c94f8e", "#5b7b3a", "#d06a1f", "#3a6ea5"];
  function shorten(s, n) { s = String(s == null ? "" : s); return s.length > n ? s.slice(0, n - 1) + "…" : s; }
  function arcPath(cx, cy, rad, a1, a2, col, w) {
    const x1 = cx + rad * Math.cos(a1), y1 = cy + rad * Math.sin(a1), x2 = cx + rad * Math.cos(a2), y2 = cy + rad * Math.sin(a2);
    const large = (a2 - a1) > Math.PI ? 1 : 0;
    return `<path d="M ${x1} ${y1} A ${rad} ${rad} 0 ${large} 1 ${x2} ${y2}" fill="none" stroke="${col}" stroke-width="${w}" stroke-linecap="butt"/>`;
  }
  function esc(x) { return String(x == null ? "" : x).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])); }
  function attr(x) { return esc(x).replace(/'/g, "&#39;"); }
  function fmtPct(v) { return (v == null ? 0 : Math.round(v)) + "%"; }
  // Decimal-aware percent formatter (matches an authors' site that shows N decimals). d=0 == fmtPct.
  function fmtPctD(v, d) { d = d || 0; const f = Math.pow(10, d); return (Math.round((v == null ? 0 : v) * f) / f).toFixed(d) + "%"; }
  function fmtScore(n) { return (typeof n === "number" && isFinite(n)) ? +n.toFixed(3) : n; }   // trims float noise e.g. 26.200000000000003 -> 26.2
  function fmtMo(v) { return v == null ? "not reached" : v <= 0 ? "immediately" : v + " mo"; }
  function firstBelow(arr, thr) { for (let i = 0; i < arr.length; i++) if (arr[i] < thr) return i; return null; }
  function seriesArr(dict, maxMonth) { const out = []; for (let m = 0; m <= maxMonth; m++) { const v = dict ? (dict[m] != null ? dict[m] : dict[String(m)]) : undefined; out.push(v != null ? Number(v) : (out.length ? out[out.length - 1] : 0)); } return out; }
  function resolveStratum(strata, score) {
    const keys = Object.keys(strata);
    for (const k of keys) { const s = strata[k]; if (s.lo != null && s.hi != null && score >= s.lo && score <= s.hi) return k; }
    for (const k of keys) { const r = String(strata[k].display || k).match(/(\d+)\s*[–-]\s*(\d+)/); if (r && score >= +r[1] && score <= +r[2]) return k; }
    for (const k of keys) { const r = k.match(/(-?\d+)\s*$/); if (r && +r[1] === score) return k; }
    for (const k of keys) { const r = String(strata[k].display || k).match(/(-?\d+)/); if (r && +r[1] === score) return k; }
    return null;
  }
  function zoneFor(cosyV, th) {
    if (cosyV < th.group2) return ["Below both cut-offs", "background:#e6f6ef;color:#0f7a54"];
    if (cosyV < th.group1) return ["Below Group 1 cut-off", "background:#fbf0dd;color:#b26a06"];
    return ["Above both cut-offs", "background:#fbe9e9;color:#b02020"];
  }
  function riskBand(row) {
    if (!row || row.pct == null) return null;
    const p = row.pct; return p < 5 ? { n: "Low risk", c: "var(--green)" } : p < 20 ? { n: "Moderate risk", c: "var(--amber-deep)" } : { n: "High risk", c: "var(--red)" };
  }
  function citation(m, plain) {
    if (!m) return "";
    let who = m.authors ? (m.authors.split(",")[0].trim() + (m.authors.indexOf(",") >= 0 ? ", et al." : "")) : (m.citation || "");
    const jy = [m.journal, m.year].filter(Boolean).join(" ");
    const doi = m.doi ? `doi:${esc(m.doi)}` : "";
    const doiHtml = m.doi ? (plain ? `doi:${esc(m.doi)}` : `<a href="https://doi.org/${esc(m.doi)}" target="_blank" rel="noopener">doi:${esc(m.doi)}</a>`) : "";
    // source_link — where the ORIGINAL tool lives (e.g. a partner site). Shown in the header
    // byline so the attribution is visible without opening the About panel.
    const sl = m.source_link;
    const slHtml = sl && sl.url
      ? (plain ? `${sl.label || "original tool"}: ${esc(sl.url.replace(/^https?:\/\//, "").replace(/\/$/, ""))}`
               : `<a href="${esc(sl.url)}" target="_blank" rel="noopener" title="${attr(sl.title || "The authors' original tool")}">${esc(sl.label || "original tool")}: ${esc(sl.url.replace(/^https?:\/\//, "").replace(/\/$/, ""))}</a>`)
      : "";
    return [esc(who), esc(jy) + (m.year ? "" : ""), doiHtml, slHtml].filter(Boolean).join(" &middot; ");
  }

  function seg2(host, items, cur, cb) {
    host.innerHTML = ""; items.forEach((it) => { const b = document.createElement("button"); b.textContent = it.l; b.className = it.v === cur ? "on" : ""; b.onclick = () => cb(it.v); host.appendChild(b); });
  }

  customElements.define("risk-calculator", RiskCalculator);
})();

/* PEP-A2HS v1 — mobile "Add to Home Screen / Install app" prompt for predictepilepsy.com.
 * Appended to risk-calculator.js / calc-finder.js / calc-home.js so it runs on every page.
 * No service worker (the site's WAF blocks same-origin JS), so: iOS gets a real home-screen
 * app via apple-touch-icon + apple-mobile-web-app-capable (opens standalone); Android/Chrome
 * uses the web manifest (name/icon) and the beforeinstallprompt when available, else a manual
 * "Add to Home screen" hint. Self-contained, runs once, dismissible, respects reduced-motion. */
(function () {
  if (window.__pepA2HS) return;            // run once even if several components load it
  window.__pepA2HS = 1;
  var W = window, D = document, LS = "pepA2HSdismiss";

  function cdnBase() {
    var m = null;
    (D.scripts ? [].slice.call(D.scripts) : []).some(function (s) {
      if (s.src && /predictepilepsy-riskcalc@[0-9a-f]{7,40}/.test(s.src)) {
        m = s.src.replace(/\/(risk-calculator|calc-finder|calc-home|pep-a2hs)\.js.*$/, ""); return true;
      }
      return false;
    });
    return m || "https://cdn.jsdelivr.net/gh/sbrka/predictepilepsy-riskcalc@main";
  }
  var BASE = cdnBase(), ICON = BASE + "/icons/app-icon-192.png";

  function head(tag, attrs) {
    for (var k in attrs) { /* skip if an equivalent tag already exists */ }
    var el = D.createElement(tag);
    for (var a in attrs) el.setAttribute(a, attrs[a]);
    D.head.appendChild(el); return el;
  }
  function ensureMeta() {
    if (!D.querySelector('link[rel="manifest"]'))
      head("link", { rel: "manifest", href: BASE + "/manifest.webmanifest", crossorigin: "anonymous" });
    if (!D.querySelector('meta[name="theme-color"]'))
      head("meta", { name: "theme-color", content: "#135ba8" });
    if (!D.querySelector('link[rel="apple-touch-icon"]'))
      head("link", { rel: "apple-touch-icon", href: BASE + "/icons/app-icon-180.png" });
    if (!D.querySelector('meta[name="apple-mobile-web-app-capable"]'))
      head("meta", { name: "apple-mobile-web-app-capable", content: "yes" });
    if (!D.querySelector('meta[name="mobile-web-app-capable"]'))
      head("meta", { name: "mobile-web-app-capable", content: "yes" });
    if (!D.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]'))
      head("meta", { name: "apple-mobile-web-app-status-bar-style", content: "black-translucent" });
    if (!D.querySelector('meta[name="apple-mobile-web-app-title"]'))
      head("meta", { name: "apple-mobile-web-app-title", content: "predictepilepsy" });
  }

  var deferred = null;
  W.addEventListener("beforeinstallprompt", function (e) { e.preventDefault(); deferred = e; });

  function isStandalone() {
    return (W.matchMedia && W.matchMedia("(display-mode: standalone)").matches) || W.navigator.standalone === true;
  }
  function isMobile() {
    return (W.matchMedia && (W.matchMedia("(max-width: 860px)").matches || W.matchMedia("(pointer: coarse)").matches));
  }
  function isIOS() {
    var ua = navigator.userAgent || "";
    return /iphone|ipad|ipod/i.test(ua) || (/Macintosh/.test(ua) && "ontouchend" in D);
  }
  function dismissedRecently() {
    try { var t = +localStorage.getItem(LS) || 0; return (Date.now() - t) < 30 * 864e5; } catch (e) { return false; }
  }

  function css() {
    if (D.getElementById("pep-a2hs-css")) return;
    var s = D.createElement("style"); s.id = "pep-a2hs-css";
    s.textContent =
      '#pepA2HS{position:fixed;left:12px;right:12px;bottom:calc(12px + env(safe-area-inset-bottom));z-index:2147483000;' +
      'background:#fff;border:1px solid #dce6f0;border-radius:16px;box-shadow:0 10px 34px rgba(14,40,74,.24);' +
      'font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:#16202b;' +
      'padding:13px 14px;display:flex;gap:12px;align-items:center;max-width:520px;margin:0 auto;' +
      'transform:translateY(140%);transition:transform .34s cubic-bezier(.2,.8,.2,1)}' +
      '#pepA2HS.show{transform:translateY(0)}' +
      '#pepA2HS .ic{width:46px;height:46px;border-radius:12px;flex:0 0 auto;box-shadow:0 3px 10px rgba(14,40,74,.28)}' +
      '#pepA2HS .tx{flex:1;min-width:0}' +
      '#pepA2HS .tt{font-weight:750;font-size:14.5px;line-height:1.2}' +
      '#pepA2HS .ts{font-size:12.5px;color:#5c6a78;margin-top:3px;line-height:1.35}' +
      '#pepA2HS .ts b{color:#135ba8}' +
      '#pepA2HS .btn{border:0;background:linear-gradient(150deg,#2472c8,#0e4a8a);color:#fff;font-weight:700;' +
      'font-size:13.5px;padding:9px 15px;border-radius:999px;cursor:pointer;flex:0 0 auto;white-space:nowrap}' +
      '#pepA2HS .x{border:0;background:transparent;color:#98a6b5;font-size:20px;line-height:1;cursor:pointer;' +
      'flex:0 0 auto;padding:2px 4px;align-self:flex-start}' +
      '@media(prefers-reduced-motion:reduce){#pepA2HS{transition:none}}' +
      '@media(prefers-color-scheme:dark){#pepA2HS{background:#17222c;border-color:#283743;color:#e7eef4}' +
      '#pepA2HS .ts{color:#9fb0be}}';
    D.head.appendChild(s);
  }

  function close(persist) {
    var b = D.getElementById("pepA2HS"); if (!b) return;
    b.classList.remove("show");
    setTimeout(function () { b.remove(); }, 360);
    if (persist) { try { localStorage.setItem(LS, Date.now()); } catch (e) {} }
  }

  function show() {
    if (D.getElementById("pepA2HS")) return;
    css();
    var ios = isIOS();
    var wrap = D.createElement("div"); wrap.id = "pepA2HS"; wrap.setAttribute("role", "dialog"); wrap.setAttribute("aria-label", "Add predictepilepsy to your home screen");
    var line = deferred
      ? "Quick, one-tap access to this calculator."
      : (ios
        ? 'Tap <b>Share&nbsp;&#x2191;</b>, then <b>Add to Home&nbsp;Screen</b>.'
        : 'Open the browser <b>&#8942;&nbsp;menu</b>, then <b>Add to Home&nbsp;screen</b>.');
    var action = deferred ? '<button class="btn" id="pepInstall">Install</button>' : '';
    wrap.innerHTML =
      '<img class="ic" src="' + ICON + '" alt="" width="46" height="46">' +
      '<div class="tx"><div class="tt">Add to home screen</div>' +
      '<div class="ts">' + line + '</div></div>' +
      action +
      '<button class="x" id="pepClose" aria-label="Dismiss">&times;</button>';
    D.body.appendChild(wrap);
    requestAnimationFrame(function () { wrap.classList.add("show"); });
    var ib = D.getElementById("pepInstall");
    if (ib) ib.addEventListener("click", function () {
      if (!deferred) return;
      deferred.prompt();
      deferred.userChoice.then(function () { deferred = null; close(true); });
    });
    D.getElementById("pepClose").addEventListener("click", function () { close(true); });
  }

  function maybeShow() {
    if (isStandalone() || !isMobile() || dismissedRecently()) return;
    setTimeout(show, 1200);
  }

  function boot() { try { ensureMeta(); } catch (e) {} maybeShow(); }
  if (D.readyState === "loading") D.addEventListener("DOMContentLoaded", boot); else boot();
})();
