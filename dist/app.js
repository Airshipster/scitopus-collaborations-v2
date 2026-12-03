import { Graph, categoryColor } from "./graph.js";

import { AvatarStore } from "./avatars.js";

import { loadState, saveState, saveThemePreference, defaults, filterGraph, filterRelation, authorComponents, matchingNodes, presetState, presetChannelCounts, KIND_LABELS, groupEvidenceMentions, formatEvidenceGroup, MODE_NAMES, DEFAULT_KINDS, IS_NEON } from "./state.js?v=20261112-evidence-alignment";

const $ = selector => document.querySelector(selector);

const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
}[c]));

const fmt = value => new Intl.NumberFormat("ru-RU").format(value || 0);

const pluralRule = new Intl.PluralRules("ru");

const counted = (value, forms) => fmt(value) + " " + forms[pluralRule.select(value) === "one" ? 0 : pluralRule.select(value) === "few" ? 1 : 2];

const date = value => value ? new Intl.DateTimeFormat("ru-RU", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Baku"
}).format(new Date(value.length === 10 ? value + "T12:00:00+04:00" : value)) : "дата неизвестна";

const youtube = id => "https://www.youtube.com/channel/" + encodeURIComponent(id);

let data, state, network, graph, avatarStore, byId, allStats, indexLimit = 100, evidenceRequest = 0, playTimer = null, months = [], toastTimer, detailsKey = "", railKey = "", searchTimer, videoPlayerTrigger = null, videoPlayerEpoch = 0;

const KIND_HELP = {
    video: "Ссылка на ролик другого канала в описании исходного видео.",
    channel: "Обычная, custom или legacy-ссылка на канал в описании видео. Это может быть источник, рекомендация или участник.",
    "handle-link": "Ссылка вида youtube.com/@handle в описании видео.",
    handle: "Текстовое упоминание @handle в описании видео.",
    title: "Автоматическое сопоставление в заголовке: совпадение названия может быть ошибочным."
};

function setupFolderTabs() {
    if (!IS_NEON) return;
    const buttons = [ ...document.querySelectorAll("[data-preset]") ];
    for (const button of buttons) button.insertAdjacentHTML("afterbegin", '<svg class="folder-outline" aria-hidden="true" focusable="false"><path></path></svg>');
    let frame;
    const draw = () => {
        frame = null;
        for (const button of buttons) {
            const label = button.querySelector(".preset-label"), outline = button.querySelector(".folder-outline");
            const width = button.clientWidth, height = button.offsetHeight, box = label.getBoundingClientRect();
            if (!width || !box.width) continue;
            const tabWidth = Math.min(width - 12, Math.ceil(box.width) + 8), tabHeight = Math.ceil(box.height);
            outline.setAttribute("viewBox", `0 0 ${width} ${height}`);
            outline.querySelector("path").setAttribute("d", `M1 ${height - 1}V${tabHeight + 7}L6 1H${tabWidth - 8}L${tabWidth} ${tabHeight}H${width - 1}V${height - 1}`);
            button.dataset.folderTabWidth = tabWidth;
            button.dataset.folderTabHeight = tabHeight;
        }
    };
    const schedule = () => {
        if (!frame) frame = requestAnimationFrame(draw);
    };
    const observer = new ResizeObserver(schedule);
    observer.observe($("#presets"));
    document.fonts.ready.then(schedule);
    schedule();
}

function toast(text) {
    $("#toast").textContent = text;
    $("#toast").hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => $("#toast").hidden = true, 2700);
}

function openPanel(panel) {
    document.body.dataset.panel = panel;
    $("#panel-backdrop").hidden = false;
}

function closePanels() {
    delete document.body.dataset.panel;
    $("#panel-backdrop").hidden = true;
}

function badge(node) {
    return node.partner ? '<span class="badge partner">Партнёр SciTopus</span>' : node.listed ? '<span class="badge">В каталоге SciTopus</span>' : '<span class="badge">Внешний канал</span>';
}

function nodeDot(node) {
    return '<i class="mini-dot ' + (node.listed ? "" : "external") + '" style="background:' + esc(node.listed ? categoryColor(node.category, data.categories) : "var(--external)") + '"></i>';
}

function stat(value, label) {
    return '<div class="stat"><b>' + (value == null ? "—" : fmt(value)) + "</b><span>" + esc(label) + "</span></div>";
}

function panelHeader(label, close = true) {
    return '<div class="eyebrow"><span>' + esc(label) + "</span>" + (close ? '<button class="detail-close" data-clear-selection aria-label="Закрыть подробности">×</button>' : '<button class="mobile-only detail-close" data-close-panel aria-label="Закрыть панель">×</button>') + "</div>";
}

function relationDescription(r, selected = "") {
    if (r.sameAuthor) return "Внутри одного автора / проекта";
    if (r.directions.length > 1) return "Упоминают друг друга";
    const d = r.directions[0];
    if (!d) return "Нет упоминаний в выборке";
    if (selected) return d.from === selected ? "Канал упоминает" : "Канал упоминается";
    return "Одно направление";
}

function relationTitle(r) {
    if (r.directions.length === 1) {
        const d = r.directions[0];
        return esc(byId.get(d.from)?.name) + " → " + esc(byId.get(d.to)?.name);
    }
    return esc(byId.get(r.a)?.name) + " ↔ " + esc(byId.get(r.b)?.name);
}

function update({layout: layout = true, details: details = true} = {}) {
    if (playTimer && (state.mode !== "timeline" || state.tab !== "map")) stopPlayback();
    state = saveState(state, data.categories);
    document.documentElement.dataset.theme = state.theme;
    if (IS_NEON) $("#theme").checked = state.theme === "dark"; else $("#theme").textContent = state.theme === "dark" ? "Светлая" : "Тёмная";
    document.body.dataset.mode = state.mode;
    $("#search").value = state.query;
    $("#clear-search").hidden = !state.query;
    $("#scope").value = state.scope;
    $("#partner-filter").value = state.partner;
    $("#min-count").value = state.min;
    $("#min-range").max = Math.max(50, state.min);
    $("#min-range").value = state.min;
    $("#min-count").disabled = state.mode === "authors";
    $("#min-range").disabled = state.mode === "authors";
    const checks = {
        "#active-only": "active",
        "#isolates": "isolates",
        "#signal-only": "signal",
        "#show-groups": "groups",
        "#show-labels": "labels",
        "#show-counts": "counts",
        "#show-avatars": "avatars",
        "#motion": "motion"
    };
    for (const [selector, key] of Object.entries(checks)) $(selector).checked = state[key];
    $("#avatar-toggle").setAttribute("aria-pressed", String(state.avatars));
    $("#avatar-toggle").textContent = "Аватарки · " + (state.avatars ? "вкл" : "выкл");
    if ($("#motion-toggle")) {
        $("#motion-toggle").setAttribute("aria-pressed", String(state.motion));
        $("#motion-toggle").textContent = "Движение · " + (state.motion ? "вкл" : "выкл");
    }
    if ($("#intro-replay")) $("#intro-replay").disabled = state.tab !== "map" || !state.motion || matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (avatarStore) avatarStore.setEnabled(state.avatars);
    document.querySelectorAll("[data-name-mode]").forEach(el => el.setAttribute("aria-pressed", String(el.dataset.nameMode === state.nameMode)));
    document.querySelectorAll("[data-rail-tab]").forEach(el => el.setAttribute("aria-pressed", String(el.dataset.railTab === state.railTab)));
    document.querySelectorAll("[data-highlight-category]").forEach(el => el.setAttribute("aria-pressed", String(el.dataset.highlightCategory === state.highlightCategory)));
    if ($("#preset-pane")) {
        $("#preset-pane").hidden = state.railTab !== "cases";
        $("#filter-pane").hidden = state.railTab !== "filters";
        if (railKey !== state.railTab) {
            $("#filters").scrollTop = 0;
            railKey = state.railTab;
        }
    }
    $("#show-groups").disabled = [ "authors", "timeline" ].includes(state.mode);
    $("#isolates").disabled = state.mode === "authors";
    document.querySelectorAll("[data-kind]").forEach(el => el.checked = state.kinds.includes(el.dataset.kind));
    document.querySelectorAll("[data-category]").forEach(el => el.checked = state.categories.includes(el.dataset.category));
    $("#category-count").textContent = state.categories.length + "/" + data.categories.length;
    document.querySelectorAll("[data-preset]").forEach(el => el.classList.toggle("active", el.dataset.preset === state.preset));
    document.querySelectorAll("[data-mode]").forEach(el => el.setAttribute("aria-pressed", String(el.dataset.mode === state.mode)));
    document.querySelectorAll("[data-tab]").forEach(el => el.setAttribute("aria-pressed", String(el.dataset.tab === state.tab)));
    $("#map-view").hidden = state.tab !== "map";
    $("#index-view").hidden = state.tab !== "index";
    $("#about-view").hidden = state.tab !== "about";
    $("#modes").hidden = state.tab !== "map";
    network = filterGraph(data, state);
    document.querySelectorAll("[data-highlight-category]").forEach(el => {
        const b = el.querySelector("b");
        if (b) b.textContent = fmt(network.nodes.filter(n => (n.listed ? n.category : "Внешние каналы") === el.dataset.highlightCategory).length);
    });
    $("#mode-label").textContent = (state.tab === "map" ? MODE_NAMES[state.mode] : state.tab === "index" ? "Каталог каналов" : "Источники и метод").toLocaleUpperCase("ru");
    $("#selection-summary").textContent = state.mode === "authors" ? counted(network.nodes.length, [ "канал", "канала", "каналов" ]) + " · " + counted(network.authorLinks.length, [ "связь", "связи", "связей" ]) + " одного проекта" : counted(network.nodes.length, [ "канал", "канала", "каналов" ]) + " · " + counted(network.relations.length, [ "пара", "пары", "пар" ]) + " · " + counted(network.mentions, [ "упоминание", "упоминания", "упоминаний" ]);
    $("#graph-empty").hidden = network.nodes.length > 0 || state.tab !== "map";
    if (state.mode === "authors") {
        $("#graph-empty strong").textContent = "Авторских групп в этой выборке нет";
        $("#graph-empty p").textContent = "Расширьте категории или измените статус партнёрства.";
    } else {
        $("#graph-empty strong").textContent = "Связей в этой выборке нет";
        $("#graph-empty p").textContent = "Уменьшите порог или измените фильтры.";
    }
    $("#timeline").hidden = state.mode !== "timeline" || state.tab !== "map";
    if (state.mode === "timeline") {
        $("#timeline-range").max = months.length - 1;
        const index = state.dateTo ? Math.max(0, months.findIndex(m => m.to >= state.dateTo)) : months.length - 1;
        $("#timeline-range").value = index;
        $("#timeline-date").textContent = months[index]?.label || "все даты";
    }
    if (layout) {
        graph.setGraph(network, state);
        if (state.tab === "map") setTimeout(() => graph.resize(), 0);
    } else {
        graph.state = state;
        graph.readTheme();
        graph.invalidate();
    }
    if (details) renderDetails();
    if (state.tab === "index") renderIndex();
    if (state.tab === "about") {
        renderAbout();
        $("#about-view").insertAdjacentHTML("beforeend", '<h2>Библиотека и авторство</h2><p>Визуализация: <a href="https://d3js.org/" target="_blank" rel="noreferrer">D3 7.9.0</a> · Mike Bostock · ISC. Интерфейс, раскладки, анимация и правила связей разработаны для SciTopus. <a href="/vendor/d3.LICENSE.txt" target="_blank" rel="noreferrer">Текст лицензии D3</a>.</p>');
    }
}

function reset() {
    clearTimeout(searchTimer);
    stopPlayback();
    const visual = {
        theme: state.theme,
        avatars: state.avatars,
        motion: state.motion,
        labels: state.labels,
        counts: state.counts,
        nameMode: state.nameMode
    };
    state = {
        ...defaults(data.categories),
        ...visual
    };
    indexLimit = 100;
    update();
    closePanels();
    graph.fit();
}

function selectNode(id, {keepMode: keepMode = false} = {}) {
    state.selected = id;
    state.relation = "";
    state.direction = "all";
    state.tab = "map";
    if (!keepMode && state.mode !== "authors") state.mode = "orbit";
    update();
    if (innerWidth <= 800) openPanel("details");
}

function selectRelation(id) {
    state.relation = id;
    state.tab = "map";
    const r = network.relations.find(r => r.id === id) || data.relations.find(r => r.id === id);
    if (!r) return;
    graph.relation = id;
    update({
        layout: false
    });
    if (innerWidth <= 800) openPanel("details");
}

function clearSelection() {
    state.selected = "";
    state.relation = "";
    state.direction = "all";
    if (state.mode === "orbit") state.mode = "network";
    update();
    closePanels();
}

function renderDetails() {
    evidenceRequest++;
    const key = state.relation ? "relation:" + state.relation : state.selected ? "node:" + state.selected : "overview:" + state.mode;
    if (key !== detailsKey) {
        $("#details").scrollTop = 0;
        detailsKey = key;
    }
    const authorRelation = state.relation && data.relations.find(r => r.id === state.relation && r.sameAuthor);
    const relation = state.relation && (network.relations.find(r => r.id === state.relation) || (authorRelation ? filterRelation(authorRelation, state) : null));
    if (relation) return renderRelation(relation);
    if (state.relation) {
        state.relation = "";
        graph.relation = "";
        saveState(state, data.categories);
        graph.invalidate();
    }
    const node = byId.get(state.selected);
    if (node) return renderNode(node);
    renderOverview();
}

function renderOverview() {
    const rank = [ ...network.nodes ].sort((a, b) => b.degree - a.degree || b.mentions - a.mentions).slice(0, 12);
    $("#details-content").innerHTML = panelHeader("SCITOPUS / ОБЗОР", false) + '<h1>Кто кого<br>упоминает.</h1><p class="lead">Каналы, ссылки и авторские проекты русскоязычного научпопа.</p><div class="stats">' + stat(network.nodes.length, "КАНАЛОВ В ВЫБОРКЕ") + stat(network.relations.length, "ПАР КАНАЛОВ") + stat(network.mentions, "УПОМИНАНИЙ") + stat(network.uniqueVideos, "ИСХОДНЫХ ВИДЕО") + '</div><p class="description">Каждая обычная линия объединяет найденные упоминания между двумя каналами. Направление показывает, кто разместил ссылку или текстовое упоминание.</p><p class="description">Зелёные линии соединяют каналы одного автора / проекта. Они показаны отдельно от обычных упоминаний.</p><p class="quiet">Наличие ссылки не доказывает совместную работу. Отсутствие линии не доказывает отсутствие взаимодействия.</p><h3 class="subheading">' + (state.mode === "authors" ? "КАНАЛЫ АВТОРСКИХ ПРОЕКТОВ" : "БОЛЬШЕ ВСЕГО СВЯЗЕЙ") + "</h3>" + rank.map(n => '<button class="rank-row" data-node="' + esc(n.id) + '">' + nodeDot(n) + '<span class="name">' + esc(n.name) + "<small>" + esc(n.partner ? "Партнёр SciTopus" : n.listed ? n.category : "Внешний канал") + "</small></span><b>" + fmt(n.degree) + "</b></button>").join("") + '<h3 class="subheading">ДВА СНИМКА ДАННЫХ</h3><p class="quiet">История упоминаний: до ' + date(data.meta.lastDate) + ".<br>Каталог и партнёрство: " + date(data.meta.catalogRetrievedAt) + '.</p><div class="detail-actions"><button data-about>Как читать эту карту </button></div>';
    if (state.mode === "authors") {
        const ids = new Set(network.nodes.map(n => n.id));
        $("#details-content h1").innerHTML = "Один автор.<br>Разные каналы.";
        $("#details-content .stats").innerHTML = stat(ids.size, "КАНАЛОВ В ВЫБОРКЕ") + stat(network.authorLinks.length, "АВТОРСКИХ СВЯЗЕЙ") + stat(authorComponents(data.groups, ids).length, "ОБЪЕДИНЕНИЙ") + stat(data.groups.filter(g => g.members.filter(id => ids.has(id)).length > 1).length, "РЕДАКТОРСКИХ ГРУПП");
        $("#details-content .description").textContent = "Здесь показаны только редакторские группы каналов одного автора / проекта. Для истории ссылок откройте канал и перейдите к его упоминаниям.";
    } else if (IS_NEON) {
        $("#details-content h1").innerHTML = "Научпоп.<br>Карта связей.";
        $("#details-content .lead").textContent = "Кто на кого ссылается — в роликах и описаниях.";
        $("#details-content .stats").innerHTML = stat(network.nodes.length, "КАНАЛОВ") + stat(network.relations.length, "ПАР") + stat(network.uniqueVideos, "ВИДЕО") + stat(network.mentions, "УПОМИНАНИЙ В ВЫБОРКЕ");
        const totals = {};
        for (const r of network.relations) for (const [k, v] of Object.entries(r.types)) totals[k] = (totals[k] || 0) + v;
        const colors = {
            video: "#ff694c",
            channel: "#ffcd66",
            "handle-link": "#73bdff",
            handle: "#be90ff",
            title: "#f481c5"
        };
        $("#details-content .stats").insertAdjacentHTML("afterend", '<div class="evidence-breakdown"><div class="source-stripe">' + Object.entries(totals).map(([k, v]) => '<i style="background:' + colors[k] + ";flex:" + v + '"></i>').join("") + "</div>" + Object.entries(totals).map(([k, v]) => '<div><i style="background:' + colors[k] + '"></i><span>' + esc(KIND_LABELS[k]) + "</span><b>" + fmt(v) + "</b></div>").join("") + "</div>");
    }
}

function renderNode(node) {
    const connected = network.relations.filter(r => r.a === node.id || r.b === node.id).sort((a, b) => b.count - a.count);
    const stats = network.stats.get(node.id) || {
        out: 0,
        in: 0,
        degree: 0
    };
    const groups = data.groups.filter(g => g.members.includes(node.id));
    const partners = groups.flatMap(g => g.members).filter(id => id !== node.id);
    const members = [ ...new Set(partners) ].map(id => byId.get(id)).filter(Boolean);
    if (state.avatars) avatarStore?.ensure(node.id);
    const avatar = state.avatars && node.avatar ? '<img class="node-avatar" data-avatar-id="' + esc(node.id) + '" src="' + esc(node.avatar) + '" alt="" referrerpolicy="no-referrer" loading="lazy">' : "";
    $("#details-content").innerHTML = panelHeader("КАНАЛ / " + (node.listed ? "КАТАЛОГ" : "ВНЕШНИЙ")) + '<div class="node-heading">' + avatar + "<div><h2>" + esc(node.name) + "</h2><small>" + esc(node.handle || node.id) + "</small></div></div><p>" + badge(node) + '</p><p class="description">' + esc(node.listed ? node.category : "Найден в истории упоминаний. Присутствие в графе не означает партнёрство со SciTopus.") + '</p><div class="detail-actions"><a href="' + youtube(node.id) + '" target="_blank" rel="noreferrer">Открыть YouTube </a><button data-focus-node="' + esc(node.id) + '">В центре карты</button></div><div class="stats">' + stat(stats.out, "УПОМИНАЕТ") + stat(stats.in, "УПОМИНАЕТСЯ") + stat(connected.length, "ПАР В ВЫБОРКЕ") + stat(node.subscribers, "ПОДПИСЧИКОВ В КАТАЛОГЕ") + "</div>" + (node.listed ? '<p class="quiet">' + (node.active ? "Активный канал каталога" : "Архивный статус каталога") + " · статус на " + date(data.meta.catalogRetrievedAt) + ".</p>" : "") + (node.noHistoricalData ? '<p class="quiet">Для этого канала ещё нет истории упоминаний в загруженном снимке.</p>' : "") + (members.length ? '<h3 class="subheading">ОДИН АВТОР / ПРОЕКТ</h3><p class="quiet">Редакторская группировка каналов, а не вывод из ссылок.</p>' + members.map(n => '<button class="rank-row" data-node="' + esc(n.id) + '">' + nodeDot(n) + '<span class="name">' + esc(n.name) + '</span><span class="badge author">проект</span></button>').join("") : "") + '<h3 class="subheading">НАЙДЕННЫЕ УПОМИНАНИЯ</h3><div class="direction-switch"><button data-direction="all" aria-pressed="' + (state.direction === "all") + '">Все</button><button data-direction="out" aria-pressed="' + (state.direction === "out") + '">Упоминает</button><button data-direction="in" aria-pressed="' + (state.direction === "in") + '">Упоминается</button></div>' + (connected.length ? connected.map(r => {
        const other = byId.get(r.a === node.id ? r.b : r.a);
        return '<button class="relation-row" data-relation="' + esc(r.id) + '">' + nodeDot(other) + '<span class="name">' + esc(other.name) + "<small>" + esc(relationDescription(r, node.id)) + " · " + fmt(r.videoCount) + " видео</small></span><b>" + fmt(r.count) + "</b></button>";
    }).join("") : '<p class="description">Нет обычных упоминаний при текущих фильтрах. Авторские связи показаны отдельно.</p>');
    if (state.mode === "authors") {
        $("#details-content .stats").innerHTML = stat(stats.degree, "СВЯЗЕЙ В ВЫБОРКЕ") + stat(groups.length, "РЕДАКТОРСКИХ ГРУПП") + stat(members.length, "ДРУГИХ КАНАЛОВ ПРОЕКТА") + stat(node.subscribers, "ПОДПИСЧИКОВ В КАТАЛОГЕ");
        const headings = $("#details-content").querySelectorAll(".subheading");
        headings[headings.length - 1].textContent = "ИСТОРИЯ УПОМИНАНИЙ";
        $("#details-content .direction-switch").innerHTML = '<button data-focus-node="' + esc(node.id) + '">Упоминания канала </button>';
        const descriptions = $("#details-content").querySelectorAll(".description");
        descriptions[descriptions.length - 1].textContent = "Откройте историю ссылок и текстовых упоминаний отдельно от авторских связей.";
    }
}

function renderRelation(relation) {
    const r = relation;
    $("#details-content").innerHTML = panelHeader(r.sameAuthor ? "УПОМИНАНИЯ ВНУТРИ ПРОЕКТА" : "ПАРА КАНАЛОВ") + "<h2>" + relationTitle(r) + "</h2>" + (r.sameAuthor ? '<span class="badge author">Один автор / проект</span>' : "") + '<div class="stats">' + stat(r.count, "УПОМИНАНИЙ") + stat(r.videoCount, "ИСХОДНЫХ ВИДЕО") + "</div>" + r.directions.map(d => '<div class="direction-total"><span>' + esc(byId.get(d.from)?.name) + " → " + esc(byId.get(d.to)?.name) + "</span><b>" + fmt(d.count) + "</b></div>").join("") + '<p class="quiet">' + date(r.firstDate) + " — " + date(r.lastDate) + '</p><div class="evidence-kind">' + Object.keys(r.types).map(k => '<span class="badge' + (k === "title" ? " signal" : "") + '">' + esc(KIND_LABELS[k]) + " · " + fmt(r.types[k]) + "</span>").join("") + "</div>" + (r.signals ? '<p class="quiet">В ' + fmt(r.signals) + " фрагментах обнаружены слова о совместном участии. Это автоматический сигнал для проверки.</p>" : "") + (r.unavailable ? '<p class="quiet">Есть историческое сопоставление по недоступной ссылке. Достоверность текущей цели не подтверждена.</p>' : "") + '<div class="detail-actions"><button data-node="' + esc(r.a) + '">' + esc(byId.get(r.a)?.name) + ' </button><button data-node="' + esc(r.b) + '">' + esc(byId.get(r.b)?.name) + ' </button></div><h3 class="subheading">ГДЕ НАЙДЕНО УПОМИНАНИЕ</h3><p id="evidence-summary" class="quiet">Читаем полную базу…</p><div id="evidence-list"><p class="evidence-loading">Загрузка примеров…</p></div>';
    loadEvidence(r, 0, true);
}

function evidenceParams(r, offset) {
    const p = new URLSearchParams({
        relation: r.id,
        offset: String(offset),
        limit: "30",
        kinds: state.kinds.join(",")
    });
    if (state.signal) p.set("signal", "1");
    if (state.dateTo) p.set("dateTo", state.dateTo);
    if (state.selected && state.direction === "out") p.set("from", state.selected);
    if (state.selected && state.direction === "in") p.set("to", state.selected);
    return p;
}

async function loadEvidence(r, offset, replace) {
    const request = ++evidenceRequest;
    try {
        const response = await fetch("/api/evidence?" + evidenceParams(r, offset), {
            cache: "no-store"
        });
        if (!response.ok) throw new Error("Не удалось прочитать примеры.");
        const result = await response.json();
        if (request !== evidenceRequest || state.relation !== r.id) return;
        $("#evidence-summary").textContent = fmt(result.uniqueVideos) + " видео · " + fmt(result.total) + " отдельных упоминаний. Показаны примеры, соответствующие фильтрам.";
        const list = $("#evidence-list");
        if (replace) list.innerHTML = "";
        list.querySelector(".load-more")?.remove();
        list.insertAdjacentHTML("beforeend", (result.items || []).map(evidenceCard).join(""));
        if (!result.items?.length && replace) list.innerHTML = '<p class="description">Примеров при текущих фильтрах нет.</p>';
        if (result.nextOffset !== null) list.insertAdjacentHTML("beforeend", '<button class="load-more" data-evidence-offset="' + result.nextOffset + '" data-evidence-relation="' + esc(r.id) + '">Ещё видео · ' + fmt(result.uniqueVideos) + " всего</button>");
    } catch (error) {
        if (request === evidenceRequest && $("#evidence-list")) $("#evidence-list").innerHTML = '<p class="description">' + esc(error.message) + "</p>";
    }
}

function contextMarkup(mention) {
    const text = mention.context || mention.rawText || "Контекст не сохранён";
    const raw = mention.rawText || "";
    let html = esc(text);
    if (raw && text.includes(raw)) {
        const needle = esc(raw);
        html = html.split(needle).join("<mark>" + needle + "</mark>");
    }
    return '<div class="evidence-kind"><span>' + esc(KIND_LABELS[mention.kind] || mention.rawType) + "</span><span>· " + (mention.location === "title" ? "Заголовок видео" : "Описание видео") + "</span>" + (mention.collabSignal ? '<span class="badge signal">сигнал участия</span>' : "") + "</div>" + (mention.kind === "title" ? '<p class="quiet">Сопоставление по названию требует проверки.</p>' : "") + (mention.resolutionStatus === "unavailable" ? '<p class="quiet">Исторически сохранённая цель: ссылка сейчас недоступна.</p>' : "") + '<div class="context">' + html + "</div>";
}

function youtubeAvatarUrl(value) {
    try {
        const url = new URL(value);
        return url.protocol === "https:" && [ "yt3.googleusercontent.com", "yt3.ggpht.com" ].includes(url.hostname) ? url.href : "";
    } catch {
        return "";
    }
}

function evidenceGroupMarkup(group) {
    const location = group.location === "title" ? "в заголовке видео" : group.location === "description" ? "в описании видео" : "место не указано";
    return '<div class="evidence-kind"><span>' + esc(formatEvidenceGroup(group)) + "</span><span>· " + location + "</span>" + (group.collabSignal ? '<span class="badge signal">сигнал участия</span>' : "") + "</div>" + (group.kind === "title" ? '<p class="quiet">Сопоставление по названию требует проверки.</p>' : "") + (group.unavailable ? '<p class="quiet">Исторически сохранённая цель: ссылка сейчас недоступна.</p>' : "");
}

function evidenceCard(item) {
    const contexts = item.mentions || [];
    const first = contexts[0] || item;
    if (!IS_NEON) return '<article class="evidence-card"><div class="evidence-head"><a href="https://www.youtube.com/watch?v=' + encodeURIComponent(item.videoId) + '" target="_blank" rel="noreferrer"><img class="evidence-thumb" src="https://i.ytimg.com/vi/' + encodeURIComponent(item.videoId) + '/mqdefault.jpg" loading="lazy" alt="" referrerpolicy="no-referrer"></a><div><a class="evidence-title" href="https://www.youtube.com/watch?v=' + encodeURIComponent(item.videoId) + '" target="_blank" rel="noreferrer">' + esc(item.title || item.videoId) + '</a><div class="evidence-meta">' + date(item.publishedAt) + " · " + counted(contexts.length, [ "упоминание", "упоминания", "упоминаний" ]) + '</div></div></div><div class="evidence-direction">' + esc(byId.get(item.from)?.name) + " → " + esc(byId.get(item.to)?.name) + "</div>" + contextMarkup(first) + (contexts.length > 1 ? "<details><summary>Ещё " + (contexts.length - 1) + " фрагментов этого видео</summary>" + contexts.slice(1).map(contextMarkup).join("") + "</details>" : "") + "</article>";
    const mentions = contexts.length ? contexts : [ item ], author = byId.get(item.from), authorId = author?.id || item.from;
    if (authorId) avatarStore?.ensure(authorId);
    const photo = youtubeAvatarUrl(author?.avatar) || youtubeAvatarUrl(avatarStore?.url(authorId));
    const initial = String(author?.name || "?").trim().slice(0, 1) || "?";
    const avatar = author ? '<span class="evidence-avatar-wrap"><span class="evidence-avatar-fallback">' + esc(initial) + '</span><img class="evidence-author-avatar" data-avatar-id="' + esc(authorId) + '"' + (photo ? ' src="' + esc(photo) + '"' : "") + ' alt="" loading="lazy" referrerpolicy="no-referrer"></span>' : "";
    const videoUrl = "https://www.youtube.com/watch?v=" + encodeURIComponent(item.videoId);
    return '<article class="evidence-card"><div class="evidence-direction">' + esc(author?.name) + " → " + esc(byId.get(item.to)?.name) + '</div><div class="evidence-video"><button type="button" class="evidence-video-preview evidence-thumb-button" data-play-video="' + esc(item.videoId) + '" data-video-title="' + esc(item.title || item.videoId) + '" data-video-channel="' + esc(authorId) + '" aria-label="Смотреть видео: ' + esc(item.title || item.videoId) + '"><img class="evidence-thumb" src="https://i.ytimg.com/vi/' + encodeURIComponent(item.videoId) + '/mqdefault.jpg" loading="lazy" alt="" referrerpolicy="no-referrer"></button><button type="button" class="evidence-title evidence-title-button" data-play-video="' + esc(item.videoId) + '" data-video-title="' + esc(item.title || item.videoId) + '" data-video-channel="' + esc(authorId) + '">' + esc(item.title || item.videoId) + '</button><div class="evidence-meta">' + date(item.publishedAt) + '</div><div class="evidence-mentions">' + groupEvidenceMentions(mentions).map(evidenceGroupMarkup).join("") + "</div>" + (author ? '<a class="evidence-author" href="' + youtube(authorId) + '" target="_blank" rel="noreferrer">' + avatar + "<span>" + esc(author.name) + "</span></a>" : "") + "</div></article>";
}

function closeEvidenceVideo(closeEvidence = false) {
    const dialog = $("#evidence-video-dialog"), media = $("#evidence-video-media"), trigger = videoPlayerTrigger;
    videoPlayerEpoch++;
    media?.replaceChildren();
    if (dialog?.open) dialog.close();
    videoPlayerTrigger = null;
    if (closeEvidence) {
        clearSelection();
        return;
    }
    if (trigger?.isConnected) trigger.focus({
        preventScroll: true
    });
}

function openEvidenceVideo(videoId, title, channelId, trigger) {
    if (!IS_NEON || !/^[A-Za-z0-9_-]{11}$/.test(videoId)) return;
    const dialog = $("#evidence-video-dialog"), media = $("#evidence-video-media");
    if (!dialog || !media) return;
    const epoch = ++videoPlayerEpoch, node = byId.get(channelId);
    videoPlayerTrigger = trigger;
    $("#evidence-video-title").textContent = title;
    $("#evidence-video-channel-name").textContent = node?.name || "Канал на YouTube";
    const channelLink = $("#evidence-video-channel");
    if (node?.id) {
        channelLink.href = youtube(node.id);
        channelLink.hidden = false;
    } else {
        channelLink.removeAttribute("href");
        channelLink.hidden = true;
    }
    const avatar = $("#evidence-video-avatar"), fallback = $("#evidence-video-avatar-fallback");
    avatar.hidden = true;
    avatar.removeAttribute("src");
    fallback.textContent = (node?.name || "?").trim().slice(0, 1) || "?";
    const avatarUrl = youtubeAvatarUrl(node?.avatar || avatarStore?.url(channelId) || "");
    if (avatarUrl) {
        avatar.src = avatarUrl;
        avatar.hidden = false;
    } else if (node?.id) {
        fetch("/api/avatars?ids=" + encodeURIComponent(node.id), {
            cache: "no-store"
        }).then(response => response.ok ? response.json() : null).then(result => {
            const url = youtubeAvatarUrl(result?.entries?.[node.id]?.url || "");
            if (url && epoch === videoPlayerEpoch && dialog.open) {
                avatar.src = url;
                avatar.hidden = false;
            }
        }).catch(() => {});
    }
    $("#evidence-video-youtube").href = "https://www.youtube.com/watch?v=" + encodeURIComponent(videoId);
    const iframe = document.createElement("iframe");
    iframe.src = "https://www.youtube-nocookie.com/embed/" + encodeURIComponent(videoId) + "?autoplay=1&playsinline=1&rel=0";
    iframe.title = title;
    iframe.allow = "autoplay; encrypted-media; picture-in-picture; fullscreen";
    iframe.allowFullscreen = true;
    iframe.referrerPolicy = "strict-origin-when-cross-origin";
    media.replaceChildren(iframe);
    if (!dialog.open) dialog.showModal();
    $("#evidence-video-back").focus({
        preventScroll: true
    });
}

function renderIndex() {
    const match = matchingNodes(data, state.query);
    let nodes = data.nodes.filter(n => match.has(n.id));
    const cats = new Set(state.categories);
    nodes = nodes.filter(n => cats.has(n.listed ? n.category : "Внешние каналы") && (!state.active || !n.listed || n.active));
    if (state.scope === "internal") nodes = nodes.filter(n => n.listed);
    if (state.scope === "external") nodes = nodes.filter(n => !n.listed);
    if (state.partner === "any" || state.partner === "both") nodes = nodes.filter(n => n.partner);
    if (state.partner === "none") nodes = nodes.filter(n => !n.partner);
    nodes.sort((a, b) => (allStats.get(b.id)?.degree || 0) - (allStats.get(a.id)?.degree || 0) || a.name.localeCompare(b.name, "ru"));
    $("#index-view").innerHTML = '<div class="index-header"><h1>Каталог каналов</h1><span>' + fmt(nodes.length) + ' В ВЫБОРКЕ</span></div><p class="quiet">Все доступные каналы, включая не связанные в выбранном графе. Числа справа — за всю историю базы.</p><div class="index-list">' + nodes.slice(0, indexLimit).map(n => {
        const stats = allStats.get(n.id) || {
            degree: 0,
            mentions: 0
        };
        return '<button class="index-row" data-node="' + esc(n.id) + '">' + nodeDot(n) + '<span class="name">' + esc(n.name) + "<small>" + esc(n.listed ? n.category : "Внешний канал") + " " + (n.partner ? '<span class="badge partner">Партнёр</span>' : "") + '</small></span><span class="figures">' + fmt(stats.degree) + " пар<span>" + fmt(stats.mentions) + " упоминаний</span></span></button>";
    }).join("") + "</div>" + (nodes.length > indexLimit ? '<button class="index-more" id="index-more">Показать ещё 100 каналов</button>' : "") + (!nodes.length ? '<p class="index-empty">Каналов с такими условиями не найдено. Измените фильтры или очистите поиск.</p>' : "");
}

function renderAbout() {
    $("#about-view").innerHTML = '<div class="eyebrow">SCITOPUS / ИСТОЧНИКИ</div><h1>Что означает линия.</h1><p>Граф построен по сохранённым упоминаниям в заголовках и описаниях YouTube-видео. Направление всегда идёт от канала, опубликовавшего видео, к упомянутому каналу. Положение точек на карте направление не определяет.</p><table><thead><tr><th>СВИДЕТЕЛЬСТВО</th><th>КАК ЧИТАТЬ</th></tr></thead><tbody>' + Object.entries(KIND_HELP).map(([k, t]) => "<tr><td>" + esc(KIND_LABELS[k]) + "</td><td>" + esc(t) + "</td></tr>").join("") + '<tr><td>Один автор / проект</td><td>Редакторская группировка каналов. Не создаётся автоматически из ссылок.</td></tr></tbody></table><div class="about-note"><p>Упоминание может быть ссылкой на источник, рекомендацией или описанием участника. Слова рядом и совпадения названий не доказывают коллаборацию. В заголовках обнаружены реальные ложные совпадения.</p></div><h2>Каталог и партнёрство</h2><p>Это независимые признаки. Партнёрство берётся из явной отметки актуального каталога SciTopus. Внешний канал определяется отсутствием в доступном каталоге, а не тематикой его видео. ' + fmt(data.meta.partnerChannels) + " каналов имеют отметку партнёра.</p><h2>Объём и даты</h2><table><tbody><tr><td>Упоминания</td><td>" + fmt(data.meta.mentions) + " сохранённых строк</td></tr><tr><td>Исходные видео</td><td>" + fmt(data.meta.uniqueSourceVideos) + " уникальных видео</td></tr><tr><td>Пары каналов</td><td>" + fmt(data.meta.relations) + "; авторские упоминания отделены в обычной сети</td></tr><tr><td>История видео</td><td>" + date(data.meta.firstDate) + " — " + date(data.meta.lastDate) + "</td></tr><tr><td>Снимок истории</td><td>" + date(data.meta.graphGeneratedAt) + "</td></tr><tr><td>Каталог и партнёры</td><td>" + date(data.meta.catalogRetrievedAt) + "</td></tr><tr><td>Недоступные ссылки</td><td>" + fmt(data.meta.unavailableMappings || 0) + " исторических сопоставления; помечены в примерах</td></tr></tbody></table><p>Новая загрузка каталога не дополняет июльскую историю упоминаний. База не содержит постов YouTube, полного состава гостей и подтверждённых владельцев всех каналов. Отсутствие упоминания здесь не означает отсутствие реального взаимодействия.</p><h2>Как считаются числа</h2><p>Упоминание — отдельная сохранённая ссылка или текстовый фрагмент. Одно видео может содержать несколько упоминаний того же канала. Счётчик видео удаляет такие повторы. В примерах можно раскрыть все фрагменты одного видео; ограничение старой карты на первые 80 примеров снято.</p><h2>Режим «Во времени»</h2><p>Показывает накопленные упоминания по дате публикации исходного видео, в часовом поясе Баку. Это не дата появления знакомства или начала сотрудничества. Авторские группы не имеют временной датировки и в этом режиме не добавляются.</p>";
}

function preset(name) {
    clearTimeout(searchTimer);
    stopPlayback();
    state = presetState(name, data.categories, state);
    indexLimit = 100;
    update();
    if (innerWidth <= 800) closePanels();
}

function stopPlayback() {
    if (playTimer) clearInterval(playTimer);
    playTimer = null;
    $("#timeline-play").textContent = "▶";
    $("#timeline-play").setAttribute("aria-label", "Начать воспроизведение");
    $("#timeline-play").setAttribute("aria-pressed", "false");
}

function setTimeline(index) {
    const month = months[Math.max(0, Math.min(months.length - 1, index))];
    if (!month) return;
    state.dateTo = month.to;
    state.selected = "";
    state.relation = "";
    state.direction = "all";
    update();
}

function startPlayback(index) {
    if (!months.length) return;
    setTimeline(index);
    if (months.length < 2) return;
    $("#timeline-play").textContent = "Ⅱ";
    $("#timeline-play").setAttribute("aria-label", "Остановить воспроизведение");
    $("#timeline-play").setAttribute("aria-pressed", "true");
    playTimer = setInterval(() => {
        index++;
        if (index >= months.length) {
            stopPlayback();
            return;
        }
        setTimeline(index);
    }, 550);
}

function togglePlayback() {
    if (playTimer) {
        stopPlayback();
        return;
    }
    let index = Number($("#timeline-range").value);
    if (index >= months.length - 1) index = 0;
    startPlayback(index);
}

function bind() {
    $("#search").addEventListener("input", e => {
        clearTimeout(searchTimer);
        const q = e.target.value;
        searchTimer = setTimeout(() => {
            state.query = q;
            state.preset = "";
            state.selected = "";
            state.relation = "";
            state.direction = "all";
            if (state.mode === "orbit") state.mode = "network";
            indexLimit = 100;
            update();
        }, 180);
    });
    $("#clear-search").onclick = () => {
        clearTimeout(searchTimer);
        state.query = "";
        state.preset = "";
        update();
        $("#search").focus();
    };
    $("#scope").onchange = e => {
        state.scope = e.target.value;
        state.preset = "";
        update();
    };
    $("#partner-filter").onchange = e => {
        state.partner = e.target.value;
        state.preset = "";
        update();
    };
    for (const [selector, key] of Object.entries({
        "#active-only": "active",
        "#isolates": "isolates",
        "#signal-only": "signal",
        "#show-groups": "groups",
        "#show-labels": "labels",
        "#show-counts": "counts",
        "#show-avatars": "avatars",
        "#motion": "motion"
    })) $(selector).onchange = e => {
        state[key] = e.target.checked;
        state.preset = "";
        update({
            layout: ![ "labels", "counts", "avatars", "motion" ].includes(key)
        });
    };
    const setMin = value => {
        state.min = Math.max(1, Math.min(1e5, Math.round(Number(value) || 1)));
        state.preset = "";
        update();
    };
    $("#min-count").onchange = e => setMin(e.target.value);
    $("#min-range").oninput = e => setMin(e.target.value);
    $("#kind-filters").onchange = () => {
        state.kinds = [ ...document.querySelectorAll("[data-kind]:checked") ].map(el => el.dataset.kind);
        state.preset = "";
        update();
    };
    $("#all-kinds").onclick = () => {
        state.kinds = Object.keys(KIND_HELP);
        state.preset = "";
        update();
    };
    $("#categories").onchange = () => {
        state.categories = [ ...document.querySelectorAll("[data-category]:checked") ].map(el => el.dataset.category);
        state.preset = "";
        update();
    };
    $("#categories-all").onclick = () => {
        state.categories = [ ...data.categories ];
        state.preset = "";
        update();
    };
    $("#categories-none").onclick = () => {
        state.categories = [];
        state.preset = "";
        update();
    };
    $("#reset").onclick = reset;
    $("#empty-reset").onclick = reset;
    $("#theme").onclick = () => {
        state.theme = state.theme === "dark" ? "light" : "dark";
        saveThemePreference(state.theme);
        update({
            layout: false,
            details: false
        });
    };
    $("#avatar-toggle").onclick = () => {
        state.avatars = !state.avatars;
        update({
            layout: false
        });
    };
    if ($("#motion-toggle")) $("#motion-toggle").onclick = () => {
        state.motion = !state.motion;
        update({
            layout: false,
            details: false
        });
    };
    $("#zoom-in").onclick = () => graph.zoomBy(1.35);
    $("#zoom-out").onclick = () => graph.zoomBy(1 / 1.35);
    $("#fit").onclick = () => graph.fit();
    $("#fullscreen").onclick = () => {
        if (document.fullscreenElement) document.exitFullscreen(); else $(".stage").requestFullscreen?.();
    };
    $("#open-filters").onclick = () => openPanel("filters");
    $("#open-details").onclick = () => openPanel("details");
    $("#panel-backdrop").onclick = closePanels;
    document.querySelectorAll(".close-panel").forEach(el => el.onclick = closePanels);
    $("#timeline-range").oninput = e => {
        stopPlayback();
        setTimeline(Number(e.target.value));
    };
    $("#timeline-play").onclick = togglePlayback;
    $("#share").onclick = async () => {
        try {
            await navigator.clipboard.writeText(location.href);
            toast("Ссылка на текущий вид скопирована");
        } catch {
            toast("Ссылка на этот вид находится в адресной строке");
        }
    };
    document.body.addEventListener("click", e => {
        const el = e.target.closest("button");
        if (!el) return;
        if (el.dataset.playVideo) {
            openEvidenceVideo(el.dataset.playVideo, el.dataset.videoTitle || el.dataset.playVideo, el.dataset.videoChannel, el);
            return;
        }
        if (el.id === "evidence-video-back") return closeEvidenceVideo(false);
        if (el.id === "evidence-video-close") return closeEvidenceVideo(true);
        if (el.dataset.railTab) {
            state.railTab = el.dataset.railTab;
            update({
                layout: false,
                details: false
            });
            return;
        }
        if (el.dataset.nameMode) {
            state.nameMode = el.dataset.nameMode;
            update({
                layout: false,
                details: false
            });
            return;
        }
        if (el.dataset.highlightCategory) {
            state.highlightCategory = state.highlightCategory === el.dataset.highlightCategory ? "" : el.dataset.highlightCategory;
            update({
                layout: false,
                details: false
            });
            return;
        }
        if (el.dataset.preset) return preset(el.dataset.preset);
        if (el.dataset.mode) {
            const enterTimeline = el.dataset.mode === "timeline" && state.mode !== "timeline";
            stopPlayback();
            state.mode = el.dataset.mode;
            state.tab = "map";
            state.preset = "";
            state.relation = "";
            state.direction = "all";
            if (state.mode !== "timeline") state.dateTo = "";
            if (state.mode === "orbit" && !state.selected) state.selected = [ ...network.nodes ].sort((a, b) => b.degree - a.degree)[0]?.id || "";
            if (state.mode !== "orbit") state.selected = "";
            if (enterTimeline) startPlayback(Math.floor((months.length - 1) / 2)); else update();
            return;
        }
        if (el.dataset.tab) {
            state.tab = el.dataset.tab;
            stopPlayback();
            update();
            return;
        }
        if (el.dataset.node) return selectNode(el.dataset.node);
        if (el.dataset.focusNode) {
            state.selected = el.dataset.focusNode;
            state.mode = "orbit";
            state.relation = "";
            state.tab = "map";
            update();
            closePanels();
            return;
        }
        if (el.dataset.relation) return selectRelation(el.dataset.relation);
        if (el.dataset.direction) {
            state.direction = el.dataset.direction;
            state.relation = "";
            update();
            return;
        }
        if (el.hasAttribute("data-clear-selection")) return clearSelection();
        if (el.hasAttribute("data-close-panel")) return closePanels();
        if (el.hasAttribute("data-about")) {
            state.tab = "about";
            update();
            closePanels();
            return;
        }
        if (el.id === "index-more") {
            indexLimit += 100;
            renderIndex();
            return;
        }
        if (el.dataset.evidenceOffset) {
            const r = data.relations.find(r => r.id === el.dataset.evidenceRelation);
            if (r) loadEvidence(r, Number(el.dataset.evidenceOffset), false);
        }
    });
    document.addEventListener("keydown", e => {
        const typing = [ "INPUT", "TEXTAREA", "SELECT" ].includes(document.activeElement?.tagName);
        if (e.key === "/" && !typing) {
            e.preventDefault();
            $("#search").focus();
        }
        if (e.key === "Escape" && $("#evidence-video-dialog")?.open) {
            e.preventDefault();
            closeEvidenceVideo(false);
            return;
        }
        if (e.key === "Escape") {
            if (document.body.dataset.panel) closePanels(); else if (state.selected || state.relation) clearSelection();
        }
    });
    window.addEventListener("popstate", () => {
        stopPlayback();
        state = loadState(data.categories);
        update();
    });
    document.addEventListener("visibilitychange", () => {
        if (document.hidden) stopPlayback();
    });
}

async function start() {
    try {
        const response = await fetch("/api/graph", {
            cache: "no-store"
        });
        if (!response.ok) throw new Error("База источников недоступна");
        data = await response.json();
        byId = new Map(data.nodes.map(n => [ n.id, n ]));
        allStats = new Map;
        for (const r of data.relations) for (const id of [ r.a, r.b ]) {
            const stats = allStats.get(id) || {
                degree: 0,
                mentions: 0
            };
            stats.degree++;
            stats.mentions += r.count;
            allStats.set(id, stats);
        }
        state = loadState(data.categories);
        if (!byId.has(state.selected)) state.selected = "";
        $("#categories").innerHTML = data.categories.map(category => '<label class="category-item"><input type="checkbox" data-category="' + esc(category) + '" checked><i style="background:' + categoryColor(category, data.categories) + '"></i><span>' + esc(category) + "</span><b>" + fmt(data.nodes.filter(n => (n.listed ? n.category : "Внешние каналы") === category).length) + "</b></label>").join("");
        const presetCounts = presetChannelCounts(data);
        document.querySelectorAll("[data-preset]").forEach(button => {
            const count = presetCounts[button.dataset.preset], counter = button.querySelector("[data-preset-count]");
            counter.textContent = fmt(count);
            counter.dataset.channelCount = String(count);
            counter.setAttribute("aria-label", counted(count, [ "канал", "канала", "каналов" ]));
            button.title = counted(count, [ "канал", "канала", "каналов" ]) + " в этой выборке";
        });
        if ($("#highlight-types")) $("#highlight-types").innerHTML = data.categories.map(c => '<button data-highlight-category="' + esc(c) + '" aria-pressed="false"><i style="background:' + categoryColor(c, data.categories) + '"></i><span>' + esc(c) + "</span><b>" + fmt(data.nodes.filter(n => (n.listed ? n.category : "Внешние каналы") === c).length) + "</b></button>").join("");
        $("#data-date").textContent = "Упоминания до " + date(data.meta.lastDate) + " · каталог " + date(data.meta.catalogRetrievedAt);
        const first = new Date(data.meta.firstDate + "T12:00:00Z"), last = new Date(data.meta.lastDate + "T12:00:00Z");
        for (let year = first.getUTCFullYear(), month = first.getUTCMonth(); year < last.getUTCFullYear() || year === last.getUTCFullYear() && month <= last.getUTCMonth(); ) {
            const end = new Date(Date.UTC(year, month + 1, 0));
            const to = end.toISOString().slice(0, 10);
            months.push({
                to: to > data.meta.lastDate ? data.meta.lastDate : to,
                label: new Intl.DateTimeFormat("ru-RU", {
                    month: "short",
                    year: "numeric",
                    timeZone: "UTC"
                }).format(end)
            });
            month++;
            if (month === 12) {
                month = 0;
                year++;
            }
        }
        const GraphClass = IS_NEON ? (await import("./v2/neon-graph.js")).NeonGraph : Graph;
        graph = new GraphClass($("#map"), data, hit => {
            if (!hit) {
                if (state.selected || state.relation) clearSelection();
                return;
            }
            if (hit.kind === "node") selectNode(hit.id); else if (hit.edge.kind === "author") {
                const pair = data.relations.find(r => r.a === hit.edge.a && r.b === hit.edge.b || r.a === hit.edge.b && r.b === hit.edge.a);
                if (pair) selectRelation(pair.id); else selectNode(hit.edge.a, {
                    keepMode: true
                });
            } else selectRelation(hit.id);
        });
        avatarStore = new AvatarStore(data.nodes, () => {
            graph.invalidate();
            const status = $("#avatar-status");
            if (status) status.textContent = state.avatars && (avatarStore.pending.size || avatarStore.toResolve.size || avatarStore.busy) ? "Обновляем аватарки YouTube…" : "";
            const selected = byId.get(state.selected), heading = $("#details-content .node-heading");
            if (state.avatars && !state.relation && selected?.avatar && heading && !heading.querySelector("img")) heading.insertAdjacentHTML("afterbegin", '<img class="node-avatar" data-avatar-id="' + esc(selected.id) + '" src="' + esc(selected.avatar) + '" alt="" referrerpolicy="no-referrer">');
        });
        graph.avatarStore = avatarStore;
        bind();
        setupFolderTabs();
        update();
        document.body.dataset.ready = "1";
        if (IS_NEON) {
            if (state.tab === "map" && state.mode === "network" && !state.selected && !state.relation) graph.startIntro(); else document.body.dataset.intro = "complete";
        }
    } catch (error) {
        document.body.dataset.intro = "complete";
        $("#selection-summary").textContent = error.message;
        $("#details-content").innerHTML = '<h2>Не удалось открыть карту</h2><p class="description">' + esc(error.message) + "</p>";
    }
}

start();