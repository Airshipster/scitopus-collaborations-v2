export const KIND_LABELS = {
    video: "Ссылка на видео",
    channel: "Ссылка на канал",
    "handle-link": "Ссылка @handle",
    handle: "Упоминание @handle",
    title: "Сигнал в заголовке",
    other: "Другой тип"
};

const EVIDENCE_KIND_FORMS = {
    video: [ "ссылка на видео", "ссылки на видео", "ссылок на видео" ],
    channel: [ "ссылка на канал", "ссылки на канал", "ссылок на канал" ],
    "handle-link": [ "ссылка на @handle", "ссылки на @handle", "ссылок на @handle" ],
    handle: [ "текстовый @handle", "текстовых @handle", "текстовых @handle" ],
    title: [ "совпадение по названию", "совпадения по названию", "совпадений по названию" ],
    other: [ "упоминание другого типа", "упоминания другого типа", "упоминаний другого типа" ],
    unknown: [ "упоминание без указанного типа", "упоминания без указанного типа", "упоминаний без указанного типа" ]
};

const EVIDENCE_PLURAL = new Intl.PluralRules("ru-RU");

const EVIDENCE_NUMBER = new Intl.NumberFormat("ru-RU");

const evidenceForm = (count, forms) => forms[EVIDENCE_PLURAL.select(count) === "one" ? 0 : EVIDENCE_PLURAL.select(count) === "few" ? 1 : 2];

export function groupEvidenceMentions(mentions) {
    if (!Array.isArray(mentions)) return [];
    const groups = new Map;
    for (const mention of mentions) {
        const kind = Object.hasOwn(EVIDENCE_KIND_FORMS, mention?.kind) ? mention.kind : "unknown";
        const location = [ "title", "description" ].includes(mention?.location) ? mention.location : "unknown";
        const collabSignal = Boolean(mention?.collabSignal), unavailable = mention?.resolutionStatus === "unavailable";
        const key = JSON.stringify([ kind, location, collabSignal, unavailable ]);
        const group = groups.get(key) || {
            kind: kind,
            location: location,
            collabSignal: collabSignal,
            unavailable: unavailable,
            count: 0
        };
        group.count++;
        groups.set(key, group);
    }
    return [ ...groups.values() ];
}

export function formatEvidenceGroup(group) {
    if (group.count === 1 && group.kind === "unknown") return "тип не указан";
    return (group.count === 1 ? "" : EVIDENCE_NUMBER.format(group.count) + " ") + evidenceForm(group.count, EVIDENCE_KIND_FORMS[group.kind] || EVIDENCE_KIND_FORMS.unknown);
}

export const DEFAULT_KINDS = [ "video", "channel", "handle-link", "handle" ];

export const MODES = [ "network", "orbit", "categories", "directions", "authors", "timeline" ];

export const MODE_NAMES = {
    network: "Сеть",
    orbit: "Окружение",
    categories: "Категории",
    directions: "Направления",
    authors: "Авторские проекты",
    timeline: "Во времени"
};

export const IS_NEON = typeof location !== "undefined" && /^(?:\/collabs)?\/v2(?:\/|$)/.test(location.pathname);

const KEY = "scitopus.collabs.local.v2." + (IS_NEON ? "neon" : "classic");

const THEME_KEY = "scitopus-collabs-v2-theme";

export function saveThemePreference(theme) {
    if (IS_NEON && [ "dark", "light" ].includes(theme)) try {
        localStorage.setItem(THEME_KEY, theme);
    } catch {}
}

export function defaults(categories = [], neon = IS_NEON) {
    return {
        version: 2,
        theme: "dark",
        tab: "map",
        mode: "network",
        preset: neon ? "" : "catalog",
        query: "",
        scope: "internal",
        partner: "all",
        active: false,
        isolates: false,
        min: neon ? 1 : 2,
        kinds: [ ...DEFAULT_KINDS ],
        categories: [ ...categories ],
        signal: false,
        mutual: false,
        groups: true,
        labels: false,
        nameMode: "off",
        railTab: "cases",
        counts: false,
        avatars: true,
        motion: !matchMedia("(prefers-reduced-motion: reduce)").matches,
        selected: "",
        relation: "",
        direction: "all",
        dateTo: ""
    };
}

export const PRESETS = [ "catalog", "partners", "external", "mutual", "authors", "signals" ];

export function presetState(name, categories = [], preferences = {}, neon = IS_NEON) {
    const state = defaults(categories, neon);
    state.preset = PRESETS.includes(name) ? name : "catalog";
    for (const key of [ "theme", "avatars", "motion", "labels", "counts", "nameMode" ]) if (key in preferences) state[key] = preferences[key];
    if (name === "partners") state.partner = "any";
    if (name === "external") {
        state.scope = "external";
        state.min = 1;
    }
    if (name === "mutual") {
        state.mutual = true;
        state.min = 1;
    }
    if (name === "authors") {
        state.mode = "authors";
        state.groups = true;
    }
    if (name === "signals") {
        state.signal = true;
        state.kinds = [ ...DEFAULT_KINDS, "title" ];
        state.min = 1;
    }
    return state;
}

export function presetChannelCounts(data, neon = IS_NEON) {
    return Object.fromEntries(PRESETS.map(name => [ name, filterGraph(data, presetState(name, data.categories, {}, neon)).nodes.length ]));
}

export function sanitize(value, categories = []) {
    const d = defaults(categories);
    if (!value || typeof value !== "object") return d;
    for (const key of [ "active", "isolates", "signal", "mutual", "groups", "labels", "counts", "motion" ]) if (typeof value[key] === "boolean") d[key] = value[key];
    if (value.version === 2 && typeof value.avatars === "boolean") d.avatars = value.avatars;
    if ([ "off", "key", "all" ].includes(value.nameMode)) d.nameMode = value.nameMode;
    if ([ "cases", "filters" ].includes(value.railTab)) d.railTab = value.railTab;
    d.highlightCategory = categories.includes(value.highlightCategory) ? value.highlightCategory : "";
    if ([ "dark", "light" ].includes(value.theme)) d.theme = value.theme;
    if ([ "map", "index", "about" ].includes(value.tab)) d.tab = value.tab;
    if (MODES.includes(value.mode)) d.mode = value.mode;
    if ([ "internal", "external", "all" ].includes(value.scope)) d.scope = value.scope;
    if ([ "all", "any", "both", "none" ].includes(value.partner)) d.partner = value.partner;
    if ([ "all", "out", "in" ].includes(value.direction)) d.direction = value.direction;
    if (Number.isFinite(Number(value.min))) d.min = Math.max(1, Math.min(1e5, Math.round(Number(value.min))));
    if (Array.isArray(value.kinds)) d.kinds = [ ...new Set(value.kinds.filter(v => v in KIND_LABELS)) ];
    if (Array.isArray(value.categories)) d.categories = [ ...new Set(value.categories.filter(v => categories.includes(v))) ];
    if (typeof value.query === "string") d.query = value.query.slice(0, 180);
    if (/^UC[A-Za-z0-9_-]{22}$/.test(value.selected || "")) d.selected = value.selected;
    if (/^relation:UC[A-Za-z0-9_-]{22}:UC[A-Za-z0-9_-]{22}$/.test(value.relation || "")) d.relation = value.relation;
    if (/^\d{4}-\d{2}-\d{2}$/.test(value.dateTo || "")) d.dateTo = value.dateTo;
    if (typeof value.preset === "string") d.preset = value.preset.slice(0, 30);
    if (d.mode !== "timeline") d.dateTo = "";
    return d;
}

export function loadState(categories) {
    let value = {};
    try {
        value = JSON.parse(sessionStorage.getItem(KEY) || (!IS_NEON ? sessionStorage.getItem("scitopus.collabs.local.v1") : "") || "{}");
    } catch {}
    const p = new URLSearchParams(location.search);
    if (p.has("view")) {
        value = {
            ...defaults(categories),
            ...Object.fromEntries(p)
        };
        value.query = p.get("q") || "";
        value.mode = p.get("view") || "network";
        value.tab = p.get("tab") || "map";
        value.preset = p.get("preset") || "";
        value.selected = p.get("c") || "";
        value.relation = p.get("r") || "";
        value.min = p.get("m") || String(defaults(categories).min);
        value.nameMode = p.get("names") || "off";
        value.railTab = p.get("rail") || "cases";
        value.highlightCategory = p.get("hi") || "";
        value.kinds = p.has("k") ? (p.get("k") || "").split(",").filter(Boolean) : DEFAULT_KINDS;
        value.categories = p.has("cat") ? (p.get("cat") || "").split("|").filter(Boolean) : categories;
        for (const key of [ "active", "isolates", "signal", "mutual", "groups", "labels", "counts", "avatars", "motion" ]) if (p.has(key)) value[key] = p.get(key) === "1";
    }
    if (IS_NEON && !p.has("theme")) try {
        const theme = localStorage.getItem(THEME_KEY);
        if ([ "dark", "light" ].includes(theme)) value.theme = theme;
    } catch {}
    return sanitize(value, categories);
}

export function saveState(s, categories) {
    const value = sanitize(s, categories);
    try {
        sessionStorage.setItem(KEY, JSON.stringify(value));
    } catch {}
    const p = new URLSearchParams;
    p.set("view", value.mode);
    p.set("preset", value.preset);
    if (IS_NEON && new URLSearchParams(location.search).get("portfolio") === "1") p.set("portfolio", "1");
    if (value.selected) p.set("c", value.selected);
    if (value.relation) p.set("r", value.relation);
    if (value.query) p.set("q", value.query);
    if (value.tab !== "map") p.set("tab", value.tab);
    if (value.scope !== "internal") p.set("scope", value.scope);
    if (value.partner !== "all") p.set("partner", value.partner);
    if (value.min !== defaults(categories).min) p.set("m", String(value.min));
    if (value.kinds.join(",") !== DEFAULT_KINDS.join(",")) p.set("k", value.kinds.join(","));
    if (value.categories.length !== categories.length) p.set("cat", value.categories.join("|"));
    for (const key of [ "active", "isolates", "signal", "mutual", "labels", "counts" ]) if (value[key]) p.set(key, "1");
    if (!value.avatars) p.set("avatars", "0");
    if (value.nameMode !== "off") p.set("names", value.nameMode);
    if (value.railTab !== "cases") p.set("rail", value.railTab);
    if (value.highlightCategory) p.set("hi", value.highlightCategory);
    if (!value.groups) p.set("groups", "0");
    if (!value.motion) p.set("motion", "0");
    if (value.direction !== "all") p.set("direction", value.direction);
    if (value.dateTo) p.set("dateTo", value.dateTo);
    if (value.theme !== "dark") p.set("theme", value.theme);
    history.replaceState(null, "", location.pathname + "?" + p.toString());
    return value;
}

const normalized = s => String(s || "").toLocaleLowerCase("ru").replace(/ё/g, "е");

export function matchingNodes(data, query) {
    const q = normalized(query).trim();
    return new Set(data.nodes.filter(n => !q || normalized(n.name + " " + n.handle + " " + n.id).includes(q)).map(n => n.id));
}

export function filterRelation(r, s) {
    const kinds = new Set(s.kinds);
    let count = 0, signals = 0, unavailable = 0;
    const dirs = [ 0, 0 ], types = {}, videos = new Set, dates = [];
    for (const o of r.observations) {
        if (!kinds.has(o[1]) || s.signal && !o[2] || s.dateTo && (!o[0] || o[0] > s.dateTo)) continue;
        const from = o[3] ? r.b : r.a, to = o[3] ? r.a : r.b;
        if (s.selected && s.direction === "out" && from !== s.selected) continue;
        if (s.selected && s.direction === "in" && to !== s.selected) continue;
        count++;
        signals += o[2];
        unavailable += o[5] || 0;
        dirs[o[3] ? 1 : 0]++;
        types[o[1]] = (types[o[1]] || 0) + 1;
        videos.add(o[4]);
        if (o[0]) dates.push(o[0]);
    }
    const directions = [];
    if (dirs[0]) directions.push({
        from: r.a,
        to: r.b,
        count: dirs[0]
    });
    if (dirs[1]) directions.push({
        from: r.b,
        to: r.a,
        count: dirs[1]
    });
    return {
        ...r,
        count: count,
        videoCount: videos.size,
        filteredVideoIds: [ ...videos ],
        signals: signals,
        unavailable: unavailable,
        types: types,
        directions: directions,
        firstDate: dates.length ? dates.reduce((a, b) => a < b ? a : b) : null,
        lastDate: dates.length ? dates.reduce((a, b) => a > b ? a : b) : null
    };
}

export function filterGraph(data, s) {
    const byId = new Map(data.nodes.map(n => [ n.id, n ]));
    const cats = new Set(s.categories);
    const matches = matchingNodes(data, s.query);
    const eligible = n => n && (!s.active || !n.listed || n.active) && cats.has(n.listed ? n.category : "Внешние каналы") && (n.listed || s.scope !== "internal");
    const pairPass = (a, b) => {
        if (!eligible(a) || !eligible(b)) return false;
        if (s.scope === "internal" && (!a.listed || !b.listed)) return false;
        if (s.scope === "external" && a.listed && b.listed) return false;
        if (s.partner === "any" && !a.partner && !b.partner) return false;
        if (s.partner === "both" && (!a.partner || !b.partner)) return false;
        if (s.partner === "none" && (a.partner || b.partner)) return false;
        return !s.query || matches.has(a.id) || matches.has(b.id);
    };
    const relations = [], used = new Set, stats = new Map;
    const ensure = id => {
        if (!stats.has(id)) stats.set(id, {
            degree: 0,
            out: 0,
            in: 0,
            mentions: 0
        });
        return stats.get(id);
    };
    for (const r of data.relations) {
        const a = byId.get(r.a), b = byId.get(r.b);
        if (r.sameAuthor || !pairPass(a, b)) continue;
        const filtered = filterRelation(r, s);
        const {count: count, directions: directions} = filtered;
        if (count < s.min || s.mutual && directions.length !== 2) continue;
        relations.push(filtered);
        used.add(r.a);
        used.add(r.b);
        ensure(r.a).degree++;
        ensure(r.b).degree++;
        for (const d of directions) {
            ensure(d.from).out += d.count;
            ensure(d.to).in += d.count;
        }
        ensure(r.a).mentions += count;
        ensure(r.b).mentions += count;
    }
    const authorLinks = [], authorPairs = new Set;
    if (s.groups && s.mode !== "timeline" || s.mode === "authors") {
        for (const g of data.groups) {
            const members = g.members.filter(id => eligible(byId.get(id)));
            if (s.mode !== "authors" && !members.some(id => used.has(id))) continue;
            if (s.query && !members.some(id => matches.has(id))) continue;
            for (let i = 0; i < members.length; i++) for (let j = i + 1; j < members.length; j++) {
                const a = members[i], b = members[j], key = [ a, b ].sort().join(":");
                if (authorPairs.has(key) || !pairPass(byId.get(a), byId.get(b))) continue;
                authorPairs.add(key);
                authorLinks.push({
                    id: "author:" + key,
                    a: a,
                    b: b,
                    kind: "author",
                    count: 0,
                    groupId: g.id
                });
                used.add(a);
                used.add(b);
            }
        }
    }
    if (s.mode === "authors") {
        relations.length = 0;
        used.clear();
        stats.clear();
        for (const e of authorLinks) {
            used.add(e.a);
            used.add(e.b);
            ensure(e.a).degree++;
            ensure(e.b).degree++;
        }
    }
    if (s.isolates && s.mode !== "authors") for (const n of data.nodes) if (eligible(n) && matches.has(n.id) && (s.scope !== "internal" || n.listed) && (s.partner === "all" || s.partner === "none" ? !n.partner || s.partner === "all" : n.partner)) used.add(n.id);
    const nodes = data.nodes.filter(n => used.has(n.id)).map(n => ({
        ...n,
        ...stats.get(n.id) || {
            degree: 0,
            out: 0,
            in: 0,
            mentions: 0
        }
    }));
    return {
        nodes: nodes,
        relations: relations,
        authorLinks: authorLinks,
        links: [ ...relations, ...authorLinks ],
        byId: byId,
        stats: stats,
        matches: matches,
        mentions: relations.reduce((s, r) => s + r.count, 0),
        uniqueVideos: new Set(relations.flatMap(r => r.filteredVideoIds || [])).size
    };
}

export function authorComponents(groups, ids) {
    const parents = new Map([ ...ids ].map(id => [ id, id ]));
    const find = id => {
        let x = id;
        while (parents.get(x) !== x) x = parents.get(x);
        return x;
    };
    for (const g of groups) {
        const members = g.members.filter(id => parents.has(id));
        for (let i = 1; i < members.length; i++) parents.set(find(members[i]), find(members[0]));
    }
    const result = new Map;
    for (const id of ids) {
        const root = find(id);
        if (!result.has(root)) result.set(root, []);
        result.get(root).push(id);
    }
    return [ ...result.values() ].filter(g => g.length > 1);
}