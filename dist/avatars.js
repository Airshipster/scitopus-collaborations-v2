const sized = url => url.replace(/=s\d+[^/]*$/, "=s160-c-k-c0x00ffffff-no-rj");

export class AvatarStore {
    constructor(nodes, onChange) {
        this.nodes = new Map(nodes.map(n => [ n.id, n ]));
        this.onChange = onChange;
        this.enabled = true;
        this.urls = new Map(nodes.filter(n => n.avatar).map(n => [ n.id, n.avatar ]));
        this.images = new Map;
        this.imageQueue = [];
        this.imageQueued = new Set;
        this.activeImages = 0;
        this.toResolve = new Set;
        this.resolved = new Set;
        this.pending = new Set;
        this.busy = false;
        this.timer = null;
        this.loaded = 0;
        this.fresh = 0;
    }
    setEnabled(enabled) {
        this.enabled = enabled;
        if (enabled) {
            this.pumpImages();
            this.pumpMetadata();
        } else {
            clearTimeout(this.timer);
            this.timer = null;
        }
        this.onChange?.();
    }
    ensure(id) {
        if (!this.enabled || !this.nodes.has(id) || this.resolved.has(id)) return;
        this.toResolve.add(id);
        if (!this.timer && !this.busy) this.timer = setTimeout(() => {
            this.timer = null;
            this.pumpMetadata();
        }, 60);
    }
    url(id) {
        return this.urls.get(id) || "";
    }
    image(id) {
        if (!this.enabled) return null;
        this.ensure(id);
        const url = this.urls.get(id);
        if (!url) return null;
        const src = sized(url), entry = this.images.get(src);
        if (entry) {
            entry.used = performance.now();
            return entry.image?.complete && entry.image.naturalWidth ? entry.image : null;
        }
        if (!this.imageQueued.has(src)) {
            this.imageQueued.add(src);
            this.imageQueue.push(src);
            this.pumpImages();
        }
        return null;
    }
    pumpImages() {
        if (!this.enabled) return;
        while (this.activeImages < 6 && this.imageQueue.length) {
            const src = this.imageQueue.shift();
            this.imageQueued.delete(src);
            this.activeImages++;
            const image = new Image;
            image.referrerPolicy = "no-referrer";
            const entry = {
                image: image,
                used: performance.now()
            };
            this.images.set(src, entry);
            const finish = success => {
                this.activeImages--;
                if (success) this.loaded++; else entry.image = null;
                if (this.images.size > 400) {
                    const oldest = [ ...this.images ].sort((a, b) => a[1].used - b[1].used)[0];
                    if (oldest) this.images.delete(oldest[0]);
                }
                this.onChange?.();
                this.pumpImages();
            };
            image.onload = () => finish(true);
            image.onerror = () => finish(false);
            image.src = src;
        }
    }
    async pumpMetadata() {
        if (!this.enabled || this.busy) return;
        const ids = [ ...this.pending, ...this.toResolve ].slice(0, 40);
        if (!ids.length) return;
        this.busy = true;
        ids.forEach(id => this.toResolve.delete(id));
        try {
            const response = await fetch("/api/avatars?ids=" + encodeURIComponent(ids.join(",")), {
                cache: "no-store"
            });
            if (!response.ok) throw new Error("avatar-request");
            const result = await response.json();
            for (const [id, item] of Object.entries(result.entries || {})) {
                this.pending.delete(id);
                if (item.status === "pending") this.pending.add(id); else this.resolved.add(id);
                if (item.url) {
                    this.urls.set(id, item.url);
                    const node = this.nodes.get(id);
                    if (node) node.avatar = item.url;
                    document.querySelectorAll('[data-avatar-id="' + id + '"]').forEach(el => {
                        if (this.enabled && el.src !== sized(item.url)) el.src = sized(item.url);
                    });
                }
                if (item.status === "fresh") this.fresh++;
            }
            this.onChange?.();
        } catch {
            ids.forEach(id => {
                this.pending.delete(id);
                this.resolved.add(id);
            });
        } finally {
            this.busy = false;
            if (this.enabled && (this.pending.size || this.toResolve.size)) this.timer = setTimeout(() => {
                this.timer = null;
                this.pumpMetadata();
            }, this.pending.size ? 1200 : 60);
        }
    }
}