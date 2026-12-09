/* Shared resume chooser modal: spotlights Modern as the main resume with one-click download and preview, with visual thumbnails of the other six styles below so visitors can see every option without an overwhelming list of text links. */
(() => {
  if (window.__ncResumeModalInit) return;
  window.__ncResumeModalInit = true;

  const STYLES = [
    { key: "modern", name: "Modern", pages: 2, file: "Modern", img: "resume-modern.jpg", desc: "Clean two page layout with a light accent. Best for hiring committees, boards, and executive searches.", main: true },
    { key: "navy", name: "Navy", pages: 2, file: "Navy", img: "resume-navy.jpg", desc: "Two columns with a dark sidebar. 2 pages." },
    { key: "executive", name: "Executive", pages: 3, file: "Executive", img: "resume-executive.jpg", desc: "One column with serif headings. 3 pages." },
    { key: "terminal", name: "Terminal", pages: 4, file: "Terminal", img: "resume-terminal.jpg", desc: "Dark command line header. 4 pages." },
    { key: "graphite", name: "Graphite", pages: 4, file: "Graphite", img: "resume-graphite.jpg", desc: "Graphite header with silver bars. 4 pages." },
    { key: "patriot", name: "Patriot", pages: 3, file: "Patriot", img: "resume-patriot.jpg", desc: "Red, white, and blue sidebar. 3 pages." },
    { key: "plain", name: "ATS Plain", pages: 4, file: "ATS_Plain", img: "resume-plain.jpg", desc: "Plain text for applicant tracking systems. 4 pages." }
  ];
  const MAIN = STYLES[0];
  const OTHERS = STYLES.slice(1);
  const BY_KEY = Object.fromEntries(STYLES.map(s => [s.key, s]));

  const STYLE_ID = "nc-resume-dlg-style";
  const ensureStyles = () => {
    if (document.getElementById(STYLE_ID)) return;
    const st = document.createElement("style");
    st.id = STYLE_ID;
    st.textContent = `
      #resume-dlg {
        border: 0;
        padding: 26px;
        border-radius: 28px;
        background: var(--surface, #ffffff);
        color: var(--ink, #0f1c2e);
        width: min(1080px, 94vw);
        max-height: 92vh;
        overflow: auto;
        box-shadow: 0 10px 40px rgba(12, 26, 46, .4);
        font-family: var(--body, "Public Sans", system-ui, sans-serif);
        text-align: left;
      }
      #resume-dlg:modal { overscroll-behavior: contain; }
      #resume-dlg::backdrop {
        background: rgba(12, 26, 46, .72);
        overflow: hidden;
        overscroll-behavior: contain;
      }
      #resume-dlg * { box-sizing: border-box; }
      #resume-dlg .rd-head { display: flex; justify-content: space-between; gap: 16px; align-items: start; margin-bottom: 18px; }
      #resume-dlg .rd-head h2 { font: 700 28px/1.1 var(--display, "Bricolage", "Arial Narrow", sans-serif); margin: 0 0 4px; color: var(--ink, #0f1c2e); }
      #resume-dlg .rd-head p { margin: 0; color: var(--ink-soft, #4d5b6e); font-size: 15.5px; }
      #rd-close { border: 0; background: var(--sky-soft, #e4eef8); color: var(--ink, #0f1c2e); font: 600 15px var(--body, "Public Sans", system-ui, sans-serif); border-radius: 999px; padding: 10px 16px; cursor: pointer; flex: none; }
      #rd-close:hover { filter: brightness(.95); }
      #resume-dlg .rd-full[hidden], #resume-dlg .rd-overview[hidden] { display: none; }

      /* Main resume spotlight */
      #resume-dlg .rd-spotlight {
        display: grid;
        grid-template-columns: 190px minmax(0, 1fr);
        gap: 24px;
        align-items: center;
        padding: 20px;
        border-radius: 20px;
        background: var(--sky-soft, #e4eef8);
        border: 1px solid color-mix(in srgb, var(--link, #1f5f9e) 22%, transparent);
        margin-bottom: 24px;
      }
      #resume-dlg .rd-spotlight-thumb { display: block; border-radius: 12px; overflow: hidden; border: 1px solid var(--line, #d9e0e9); box-shadow: 0 4px 14px rgba(12, 26, 46, .18); background: #fff; transition: transform .15s; }
      #resume-dlg .rd-spotlight-thumb:hover { transform: translateY(-2px); }
      #resume-dlg .rd-spotlight-thumb img { display: block; width: 100%; aspect-ratio: 85 / 110; object-fit: cover; object-position: top; }
      #resume-dlg .rd-badge { display: inline-block; font: 700 11.5px/1 var(--body, "Public Sans", system-ui, sans-serif); letter-spacing: .09em; text-transform: uppercase; padding: 5px 10px; border-radius: 999px; background: var(--night, #0c1a2e); color: #fff; margin-bottom: 10px; }
      #resume-dlg .rd-spotlight h3 { font: 700 24px/1.15 var(--display, "Bricolage", "Arial Narrow", sans-serif); margin: 0 0 8px; color: var(--ink, #0f1c2e); }
      #resume-dlg .rd-spotlight p { margin: 0 0 16px; color: var(--ink-soft, #4d5b6e); font-size: 15.5px; line-height: 1.5; max-width: 56ch; }
      #resume-dlg .rd-spotlight-acts { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }

      /* Other six styles gallery */
      #resume-dlg .rd-subhead { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: baseline; gap: 8px; margin: 0 0 12px; }
      #resume-dlg .rd-subhead h3 { font: 700 17px/1.2 var(--display, "Bricolage", "Arial Narrow", sans-serif); margin: 0; color: var(--ink, #0f1c2e); }
      #resume-dlg .rd-subhead span { font-size: 14px; color: var(--ink-soft, #4d5b6e); }
      #resume-dlg .rd-grid { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 14px; }
      #resume-dlg .rd-grid figure { margin: 0; display: grid; gap: 8px; align-content: start; }
      #resume-dlg .rd-grid figure > a { display: block; border-radius: 10px; overflow: hidden; border: 1px solid var(--line, #d9e0e9); box-shadow: 0 2px 8px rgba(12, 26, 46, .12); background: #fff; transition: transform .15s; }
      #resume-dlg .rd-grid figure > a:hover { transform: translateY(-2px); }
      #resume-dlg .rd-grid img { display: block; width: 100%; aspect-ratio: 85 / 110; object-fit: cover; object-position: top; }
      #resume-dlg .rd-grid figcaption { display: grid; gap: 4px; }
      #resume-dlg .rd-grid b { font: 700 15.5px/1.15 var(--display, "Bricolage", "Arial Narrow", sans-serif); color: var(--ink, #0f1c2e); }
      #resume-dlg .rd-grid small { font-size: 13px; color: var(--ink-soft, #4d5b6e); }
      #resume-dlg .rd-mini-links { display: flex; gap: 10px; flex-wrap: wrap; margin-top: 2px; font-size: 13.5px; font-weight: 600; }
      #resume-dlg .rd-mini-links a { color: var(--link, #1f5f9e); text-underline-offset: 3px; }

      /* Buttons and tabs */
      #resume-dlg .rd-btn { display: inline-flex; align-items: center; justify-content: center; gap: 8px; padding: 11px 20px; border-radius: 999px; font: 600 15px/1 var(--body, "Public Sans", system-ui, sans-serif); text-decoration: none; background: var(--accent-fill, #f2b43c); color: var(--on-accent, #0c1a2e); border: 0; cursor: pointer; }
      #resume-dlg .rd-btn:hover { background: var(--accent-fill-hover, #ffc552); }
      #resume-dlg .rd-btn-sec { display: inline-flex; align-items: center; justify-content: center; gap: 8px; padding: 11px 18px; border-radius: 999px; font: 600 15px/1 var(--body, "Public Sans", system-ui, sans-serif); text-decoration: none; background: var(--surface, #ffffff); color: var(--ink, #0f1c2e); border: 1px solid var(--line, #d9e0e9); cursor: pointer; }
      #resume-dlg .rd-btn-sec:hover { background: var(--paper, #f3f5f8); }
      #resume-dlg .rd-open { font-size: 14.5px; font-weight: 600; color: var(--link, #1f5f9e); text-underline-offset: 3px; }
      #resume-dlg .rd-tabs { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 14px; }
      #resume-dlg .rd-tabs button { border: 1px solid var(--line, #d9e0e9); background: var(--surface, #ffffff); color: var(--ink, #0f1c2e); font: 600 15px var(--body, "Public Sans", system-ui, sans-serif); border-radius: 999px; padding: 9px 16px; cursor: pointer; }
      #resume-dlg .rd-tabs button[aria-selected="true"] { background: var(--night, #0c1a2e); color: #fff; border-color: var(--night, #0c1a2e); }
      #resume-dlg .rd-tabs #rd-back { margin-left: auto; background: var(--sky-soft, #e4eef8); border-color: transparent; }
      #resume-dlg .rd-pages { max-height: min(62vh, 760px); overflow: auto; background: #dfe4ea; border-radius: 14px; padding: 18px; display: grid; gap: 18px; justify-items: center; }
      #resume-dlg img { max-height: none; }
      #resume-dlg .rd-pages img { display: block; width: min(100%, 720px); height: auto; max-height: none; aspect-ratio: 85 / 110; object-fit: contain; background: #fff; box-shadow: 0 3px 14px rgba(12, 26, 46, .25); }
      #resume-dlg .rd-act { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; margin-top: 16px; }
      #resume-dlg .rd-act span { margin-right: auto; color: var(--ink-soft, #4d5b6e); font-size: 15px; }

      @media (max-width: 920px) {
        #resume-dlg .rd-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
      }
      @media (max-width: 640px) {
        #resume-dlg { padding: 18px; border-radius: 22px; }
        #resume-dlg .rd-spotlight { grid-template-columns: 1fr; gap: 16px; padding: 16px; }
        #resume-dlg .rd-spotlight-thumb { max-width: 180px; }
        #resume-dlg .rd-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
      }
    `;
    document.head.appendChild(st);
  };

  let dlg = null;
  const ensureDialog = () => {
    if (dlg && dlg.isConnected) return dlg;
    ensureStyles();
    dlg = document.getElementById("resume-dlg");
    if (!dlg) {
      dlg = document.createElement("dialog");
      dlg.id = "resume-dlg";
      dlg.setAttribute("aria-labelledby", "rd-title");
      dlg.setAttribute("closedby", "any");
      dlg.innerHTML = `
        <div class="rd-head">
          <div>
            <h2 id="rd-title">Nic Carroll's Resume</h2>
            <p id="rd-sub">Start with the main Modern resume, or click any style below to preview every page.</p>
          </div>
          <button type="button" id="rd-close" aria-label="Close" autofocus>Close</button>
        </div>
        <div class="rd-overview" id="rd-overview">
          <div class="rd-spotlight">
            <a class="rd-spotlight-thumb" href="/index.html?resume=${MAIN.key}" data-resume="${MAIN.key}" title="Preview Both Pages">
              <img src="/assets/showcase/${MAIN.img}" alt="First page of the Modern resume">
            </a>
            <div>
              <span class="rd-badge">Main Resume</span>
              <h3>${MAIN.name} Resume (${MAIN.pages} Pages)</h3>
              <p>${MAIN.desc}</p>
              <div class="rd-spotlight-acts">
                <a class="rd-btn" href="/assets/resumes/Nic_Carroll_Resume_${MAIN.file}.pdf" download="Nic_Carroll_Resume_${MAIN.file}.pdf">Download Main Resume (PDF)</a>
                <button type="button" class="rd-btn-sec" data-resume="${MAIN.key}">Preview Both Pages</button>
                <a class="rd-open" href="/assets/resumes/Nic_Carroll_Resume_${MAIN.file}.pdf" target="_blank" rel="noopener">Open to Print</a>
              </div>
            </div>
          </div>
          <div class="rd-subhead">
            <h3>More Styles From My Resume Builder</h3>
            <span>Same career, six additional looks. Click any thumbnail to preview.</span>
          </div>
          <div class="rd-grid">
            ${OTHERS.map(s => `
              <figure>
                <a href="/index.html?resume=${s.key}" data-resume="${s.key}" title="Preview ${s.name} Resume">
                  <img src="/assets/showcase/${s.img}" alt="First page of the ${s.name} resume" loading="lazy">
                </a>
                <figcaption data-s="${s.key}">
                  <b>${s.name}</b>
                  <small>${s.pages} pages</small>
                  <div class="rd-mini-links">
                    <a href="/index.html?resume=${s.key}" data-resume="${s.key}">Preview</a>
                    <a href="/assets/resumes/Nic_Carroll_Resume_${s.file}.pdf" download="Nic_Carroll_Resume_${s.file}.pdf">PDF</a>
                  </div>
                </figcaption>
              </figure>
            `).join("")}
          </div>
        </div>
        <div class="rd-full" id="rd-full" hidden>
          <div class="rd-tabs" role="tablist" aria-label="Resume style">
            ${STYLES.map(s => `<button type="button" role="tab" data-s="${s.key}">${s.name}</button>`).join("")}
            <button type="button" id="rd-back">All Seven Styles</button>
          </div>
          <div class="rd-pages" id="rd-pages" tabindex="0" aria-label="Every page of this resume"></div>
          <div class="rd-act">
            <span id="rd-note"></span>
            <a class="rd-btn" id="rd-dl" href="#" download>Download PDF</a>
            <a class="rd-open" id="rd-print" href="#" target="_blank" rel="noopener">Open to Print</a>
          </div>
        </div>
      `;
      document.body.appendChild(dlg);
    }

    if (!dlg.dataset.bound) {
      dlg.dataset.bound = "1";
      const full = dlg.querySelector("#rd-full");
      full.querySelectorAll("[role=tab]").forEach(b => b.addEventListener("click", () => show(b.dataset.s)));
      dlg.querySelector("#rd-back").addEventListener("click", () => show("all"));
      dlg.querySelector("#rd-close").addEventListener("click", () => dlg.close());

      /* Fallback light dismiss for browsers without closedby="any" support (such as Safari). */
      if (!("closedBy" in HTMLDialogElement.prototype)) {
        const outside = e => {
          const r = dlg.getBoundingClientRect();
          return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
        };
        let pressedOutside = false;
        dlg.addEventListener("pointerdown", e => { pressedOutside = outside(e); });
        dlg.addEventListener("pointerup", e => { if (pressedOutside && outside(e)) dlg.close(); });
      }
    }
    return dlg;
  };

  const show = key => {
    const d = ensureDialog();
    if (!d || !d.showModal) return false;
    const s = BY_KEY[key];
    const overview = d.querySelector("#rd-overview");
    const full = d.querySelector("#rd-full");
    const pages = d.querySelector("#rd-pages");
    overview.hidden = !!s;
    full.hidden = !s;
    d.querySelector("#rd-title").textContent = s ? s.name + " Resume Preview" : "Nic Carroll's Resume";
    d.querySelector("#rd-sub").textContent = s
      ? `${s.pages} pages, exactly as they download and print.`
      : "Start with the main Modern resume, or click any style below to preview every page.";
    if (s) {
      const pdf = `/assets/resumes/Nic_Carroll_Resume_${s.file}.pdf`;
      pages.innerHTML = Array.from({ length: s.pages }, (_, n) =>
        `<img src="/assets/resumes/preview/${s.key}-${n + 1}.jpg" alt="${s.name} resume, page ${n + 1} of ${s.pages}" width="850" height="1100">`
      ).join("");
      pages.scrollTop = 0;
      d.querySelector("#rd-note").textContent = `${s.pages} pages, exactly as they download and print`;
      const dl = d.querySelector("#rd-dl");
      dl.href = pdf;
      dl.setAttribute("download", `Nic_Carroll_Resume_${s.file}.pdf`);
      d.querySelector("#rd-print").href = pdf;
      full.querySelectorAll("[role=tab]").forEach(b => b.setAttribute("aria-selected", String(b.dataset.s === s.key)));
    }
    if (!d.open) d.showModal();
    return true;
  };

  window.openResumeModal = key => show(key || "all");

  document.addEventListener("click", e => {
    const a = e.target.closest && e.target.closest("[data-resume], #resume-btn");
    if (!a) return;
    e.preventDefault();
    e.stopPropagation();
    document.querySelectorAll("details.menu[open]").forEach(m => { m.open = false; });
    show(a.dataset.resume || "all");
  }, true);

  const checkUrl = () => {
    const q = new URLSearchParams(location.search).get("resume");
    if (q && (BY_KEY[q] || q === "all")) {
      show(q);
      history.replaceState(null, "", location.pathname + location.hash);
    }
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", checkUrl);
  else checkUrl();
})();
