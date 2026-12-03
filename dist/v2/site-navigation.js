const toggle = document.querySelector("#site-menu-toggle");

const navigation = document.querySelector("#site-navigation");

const backdrop = document.querySelector("#site-menu-backdrop");

const mobile = matchMedia("(max-width:1023px)");

window.addEventListener("pagehide", () => {
    try {
        sessionStorage.setItem("scitopus.collabs.versions.neon", location.search);
    } catch {}
});

function closeMenu(focus = false) {
    delete document.body.dataset.siteMenu;
    toggle.setAttribute("aria-expanded", "false");
    toggle.setAttribute("aria-label", "Открыть меню");
    backdrop.hidden = true;
    if (focus) toggle.focus();
}

toggle.addEventListener("click", () => {
    if (toggle.getAttribute("aria-expanded") === "true") {
        closeMenu();
        return;
    }
    document.body.dataset.siteMenu = "open";
    backdrop.hidden = false;
    toggle.setAttribute("aria-expanded", "true");
    toggle.setAttribute("aria-label", "Закрыть меню");
});

backdrop.addEventListener("click", () => closeMenu(true));

navigation.addEventListener("click", event => {
    if (event.target.closest("a")) closeMenu();
});

document.addEventListener("keydown", event => {
    if (event.key !== "Escape") return;
    if (toggle.getAttribute("aria-expanded") === "true") {
        event.preventDefault();
        closeMenu(true);
    }
});

mobile.addEventListener("change", () => closeMenu());

new MutationObserver(() => {
    if ([ "loading", "playing" ].includes(document.body.dataset.intro)) closeMenu();
}).observe(document.body, {
    attributes: true,
    attributeFilter: [ "data-intro" ]
});