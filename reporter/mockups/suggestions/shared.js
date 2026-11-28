// Shared parts of the suggestion mockups: icons, the example content (the
// hint and its manual references) and a tiny state switcher.
//
// Markup hooks:
//   data-when="s1 doc*"  shown only in these states (a trailing * matches a prefix)
//   data-go="s3"         a click switches to that state
//   data-icon="docs"     replaced by the icon (data-size, default 16)
//   data-render="seek|answer|helped|reader"  filled from the content below
// The state is in the URL's hash (a.html#s3), so a screenshot can open it.

// Classic script: own names, the globals' own are unforgeable.
const page = globalThis.document;
const address = globalThis.location;
const hist = globalThis.history;

const PATHS = {
  report: "M4 4h16v12H9l-5 4ZM12 7.5v4M12 13.6v.1",
  check: "m5 12 5 5 9-10",
  close: "m6 6 12 12M18 6 6 18",
  send: "M4 12 20 4l-6 16-3-7Z",
  spinner: "M12 3a9 9 0 1 0 9 9",
  docs: "M4 5a2 2 0 0 1 2-2h13v15H6a2 2 0 0 0-2 2ZM4 20a2 2 0 0 0 2 1h13v-3",
  file: "M14 3H7a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V7ZM14 3v4h4M9 13h6M9 17h4",
  chevron: "m9 6 6 6-6 6",
  left: "m15 6-6 6 6 6",
  minimize: "M6 17h12",
  maximize: "M5 5h14v14H5Z",
  search: "M11 4.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 1 0 0-13ZM16 16l4.5 4.5",
  back: "M19 12H5M11 6l-6 6 6 6",
  mic: "M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3ZM5 11a7 7 0 0 0 14 0M12 18v3",
  image: "M4 5h16v14H4ZM4 16l5-5 5 5 2-2 4 4M15 9v.1",
  external:
    "M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5",
  bulb: "M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3Z",
  minus: "M6 12h12",
  plus: "M12 6v12M6 12h12",
};

function icon(name, size = 16) {
  return `<svg class="icon icon--${name}" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true"><path d="${PATHS[name]}"/></svg>`;
}

// ---------- The example: Abraxane ordered after the pharmacy's cut-off ----------

const HINT = {
  tip: "Režim Abraxane weekly má uzávěrku lékárny ve 14:30. Po ní systém podání neověří, dokud k němu nedoplníte poznámku pro lékárnu.",
  steps: [
    "Zavřete hlášku tlačítkem <b>OK</b> a u podání pá 27.11. stiskněte <b>F3-Opravit</b>.",
    `Do pole <b>Poznámka pro lékárnu</b> napište, proč podání objednáváte po uzávěrce a kdy má být připraveno. <a class="cite" href="#doc1" data-go="doc1" title="Chemoterapie – schválení">1</a>`,
    `Uložte tlačítkem <b>OK (uložit)</b> a podání znovu schvalte. Výjimku potvrdí lékárna. <a class="cite" href="#doc2" data-go="doc2" title="Elektronické objednávání do Ústavní lékárny, str. 7">2</a>`,
  ],
};

const REFS = [
  {
    n: 1,
    manual: "Chemoterapie – schválení",
    short: "Chemoterapie – schválení",
    where: "Objednávka po uzávěrce lékárny",
    kind: "md",
  },
  {
    n: 2,
    manual: "Elektronické objednávání do Ústavní lékárny",
    short: "Objednávání do lékárny",
    where: "str. 7, Uzávěrky objednávek",
    page: 7,
    pages: 18,
    kind: "pdf",
  },
];

const DOCS = {
  1: `<article class="md">
    <h1>Chemoterapie – schválení</h1>
    <h2>Kdo schvaluje</h2>
    <p>Podání chemoterapie schvaluje ošetřující lékař s oprávněním <span class="ui">Schvalování chemoterapie</span>. Bez schválení lékárna cytostatika nepřipraví.</p>
    <h2>Schválení podání</h2>
    <ol>
      <li>V kartě pacienta otevřete <span class="ui">Chemoterapie</span> a vyberte plán.</li>
      <li>V seznamu <span class="ui">Plánovaná podání</span> označte den podání.</li>
      <li>Zkontrolujte dávky a stiskněte <span class="ui">Schválit</span>. Systém podání ověří (verifikace) a odešle objednávku do lékárny.</li>
    </ol>
    <section class="cited" id="cited">
      <span class="from-here">Odsud čerpá navržené řešení</span>
      <h2><mark>Objednávka po uzávěrce lékárny</mark></h2>
      <p>Lékárna připravuje cytostatika podle objednávek přijatých do uzávěrky. U týdenních režimů (weekly) je uzávěrka ve 14:30 dne před podáním. Po uzávěrce verifikace skončí hláškou <i>Nepodařilo se provést verifikaci podání</i>.</p>
      <p>Výjimku schvaluje lékárna:</p>
      <ol>
        <li>U podání stiskněte <span class="ui">F3-Opravit</span>.</li>
        <li>Vyplňte <span class="ui">Poznámka pro lékárnu</span>: důvod pozdní objednávky a požadovaný čas přípravy.</li>
        <li>Uložte <span class="ui">OK (uložit)</span> a podání znovu schvalte.</li>
      </ol>
      <p>Lékárna výjimku potvrdí v Chameleonu, stav podání se změní na <span class="ui">Objednáno</span>. Naléhavé podání ohlaste lékárně i telefonicky.</p>
    </section>
    <h2>Zrušení schválení</h2>
    <p>Schválené podání lze zrušit tlačítkem <span class="ui">Zrušit</span>, dokud ho lékárna nezačala připravovat. Poté je nutné zrušení domluvit s lékárnou.</p>
    <h2>Redukce dávky</h2>
    <p>Redukci jedné dávky zadáte tlačítkem <span class="ui">Redukce léku 1x</span>, redukci všech dalších podání tlačítkem <span class="ui">Redukce léku</span>.</p>
  </article>`,
  2: `<div class="pdf__page">
    <header><span>Masarykův onkologický ústav · Ústavní lékárna</span><span>Elektronické objednávání</span></header>
    <h2>4 Uzávěrky objednávek</h2>
    <p>Lékárna připravuje individuálně připravovaná léčiva podle objednávek přijatých z NIS. Objednávky přijaté po uzávěrce se připravují až v dalším cyklu přípravy.</p>
    <table>
      <tr><th>Typ objednávky</th><th>Uzávěrka</th></tr>
      <tr><td>Cytostatika, standardní režimy</td><td>12:00 předchozího dne</td></tr>
      <tr><td>Cytostatika, týdenní režimy (weekly)</td><td>14:30 předchozího dne</td></tr>
      <tr><td>Podpůrná léčba</td><td>15:00 předchozího dne</td></tr>
      <tr><td>Neodkladná příprava</td><td>kdykoli, po telefonické domluvě</td></tr>
    </table>
    <h3>4.1 Objednávka po uzávěrce</h3>
    <p><span class="hl" id="cited">Objednávku po uzávěrce systém nepřijme bez poznámky pro lékárnu. Poznámka musí obsahovat důvod pozdní objednávky a požadovaný čas přípravy. Lékárna výjimku schválí nebo zamítne v NIS do 30 minut.</span></p>
    <p>Stav objednávky lékař vidí v přehledu podání. Zamítnutou objednávku je možné upravit a odeslat znovu.</p>
    <h3>4.2 Svátky a víkendy</h3>
    <p>Před svátky a víkendy platí uzávěrky posunuté na poslední pracovní den. Aktuální rozpis zveřejňuje lékárna na intranetu.</p>
    <footer>7</footer>
  </div>`,
};

// ---------- Rendering ----------

function seek() {
  return `<div class="seek" role="status">
    <p class="seek__title">${icon("spinner")} Hledám možné řešení v návodech…</p>
    <ul class="seek__steps">
      <li>${icon("check", 14)}<span>Chybová hláška: Nepodařilo se provést verifikaci podání</span></li>
      <li style="animation-delay:900ms">${icon("check", 14)}<span>Záznam obrazovky: Oprava instrukce Chemo plán</span></li>
      <li style="animation-delay:1800ms" data-now>${icon("chevron", 14)}<span>Procházím návody k chemoterapii a lékárně</span></li>
    </ul>
    <div class="seek__ghost" aria-hidden="true"><i></i><i></i><i></i><i></i></div>
  </div>`;
}

function refList(current) {
  return `<div class="refs">
    <h4>Podle návodu</h4>
    <ol>${REFS.map(
      (
        ref,
      ) => `<li><button type="button" class="ref" data-go="doc${ref.n}"${current === ref.n ? ' aria-current="true"' : ""}>
        <span class="ref__n">${ref.n}</span>
        <span class="ref__title">${ref.manual}<small>${ref.where}</small></span>
        <span class="ref__kind">${ref.kind === "pdf" ? "PDF" : ""}</span>
      </button></li>`,
    ).join("")}</ol>
  </div>`;
}

function answer(current) {
  return `<div class="answer">
    <p class="answer__lead">${HINT.tip}</p>
    <ol class="answer__steps">${HINT.steps.map((step) => `<li><span>${step}</span></li>`).join("")}</ol>
    ${refList(current)}
  </div>`;
}

function helped(question) {
  return `<div class="helped" data-helped>
    <span class="helped__q">${question}</span>
    <button type="button" class="btn btn--small" data-helped-answer="no">Nepomohlo</button>
    <button type="button" class="btn btn--small btn--green" data-helped-answer="yes">${icon("check", 14)} Vyřešeno, díky</button>
  </div>`;
}

function reader(n, options) {
  const ref = REFS.find((item) => item.n === n);
  const back = options.back
    ? `<button type="button" class="btn btn--ghost btn--small" data-go="${options.back}">${icon("back", 16)} ${options.backLabel}</button>`
    : "";
  const tabs = options.tabs
    ? `<div class="reftabs" role="tablist">${REFS.map(
        (item) =>
          `<button type="button" class="reftab" role="tab" aria-selected="${item.n === n}" data-go="doc${item.n}"><b>${item.n}</b><span>${item.short}${item.page ? `, str. ${item.page}` : ""}</span></button>`,
      ).join("")}</div>`
    : "";
  const where =
    ref.kind === "pdf"
      ? `Strana ${ref.page} z ${ref.pages}`
      : `Oddíl: ${ref.where}`;
  const content =
    ref.kind === "pdf"
      ? `<div class="pdf">
          <div class="pdf__bar">
            <button type="button" aria-label="Předchozí strana">${icon("left", 14)}</button>
            <span class="pdf__page-no">${ref.page}</span> / ${ref.pages}
            <button type="button" aria-label="Další strana">${icon("chevron", 14)}</button>
            <span class="pdf__spacer"></span>
            <button type="button" aria-label="Zmenšit">${icon("minus", 14)}</button>
            <span>100 %</span>
            <button type="button" aria-label="Zvětšit">${icon("plus", 14)}</button>
          </div>
          <div class="pdf__scroll reader__scroll">${DOCS[n]}</div>
        </div>`
      : `<div class="reader__scroll">${DOCS[n]}</div>`;
  return `<div class="reader">
    <div class="reader__head">
      <div class="reader__bar">
        ${back}
        <div class="reader__title"><b>${ref.manual}</b><small>${where}</small></div>
        <a class="btn btn--ghost btn--small" href="#" title="Otevřít celý návod v nové kartě" aria-label="Otevřít celý návod v nové kartě">${icon("external", 16)}</a>
      </div>
      ${tabs}
    </div>
    ${content}
  </div>`;
}

// ---------- States ----------

function docNumber(state) {
  return state.startsWith("doc") ? Number(state.slice(3)) : 1;
}

function matches(when, state) {
  return when
    .split(" ")
    .some((token) =>
      token.endsWith("*")
        ? state.startsWith(token.slice(0, -1))
        : token === state,
    );
}

function render(state) {
  page.body.dataset.state = state;
  for (const el of page.querySelectorAll("[data-when]")) {
    el.hidden = !matches(el.dataset.when, state);
  }
  for (const el of page.querySelectorAll("[data-render]")) {
    if (el.closest("[hidden]")) {
      continue;
    }
    const kind = el.dataset.render;
    if (kind === "seek") {
      el.innerHTML = seek();
    } else if (kind === "answer") {
      el.innerHTML = answer(
        el.dataset.current === undefined ? undefined : docNumber(state),
      );
    } else if (kind === "helped") {
      el.innerHTML = helped(el.dataset.question ?? "Pomohlo to?");
    } else if (kind === "reader") {
      el.innerHTML = reader(docNumber(state), {
        back: el.dataset.back,
        backLabel: el.dataset.backLabel ?? "Zpět",
        tabs: el.dataset.tabs !== undefined,
      });
      const scroll = el.querySelector(".reader__scroll");
      const cited = el.querySelector("#cited");
      scroll.scrollTop =
        cited.getBoundingClientRect().top -
        scroll.getBoundingClientRect().top -
        (cited.tagName === "SECTION" ? 56 : 180);
    }
  }
  for (const el of page.querySelectorAll("[data-icon]")) {
    el.outerHTML = icon(el.dataset.icon, Number(el.dataset.size ?? 16));
  }
  for (const button of page.querySelectorAll(".states button")) {
    button.setAttribute("aria-pressed", String(button.dataset.go === state));
  }
}

function go(state) {
  if (address.hash.slice(1) !== state) {
    hist.replaceState(null, "", `#${state}`);
  }
  render(state);
}

/** Builds the state buttons from [id, label] pairs and shows the hash's state. */
function initMockup(states) {
  const nav = page.querySelector(".states");
  nav.innerHTML = states
    .map(
      ([id, label]) =>
        `<button type="button" data-go="${id}">${label}</button>`,
    )
    .join("");
  page.addEventListener("click", (event) => {
    const answerButton = event.target.closest("[data-helped-answer]");
    if (answerButton) {
      const yes = answerButton.dataset.helpedAnswer === "yes";
      answerButton.closest("[data-helped]").outerHTML =
        `<p class="helped__done">${icon("check", 14)} ${yes ? "Díky. IT uvidí, že je vyřešeno." : "Díky. Hlášení řeší IT."}</p>`;
      return;
    }
    const target = event.target.closest("[data-go]");
    if (target) {
      event.preventDefault();
      go(target.dataset.go);
    }
  });
  const first = address.hash.slice(1);
  const known =
    states.some(([state]) => state === first) || first.startsWith("doc");
  go(known ? first : states[0][0]);
}

globalThis.initMockup = initMockup;
