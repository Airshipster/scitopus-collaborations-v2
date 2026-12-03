const clamp = value => Math.max(0, Math.min(1, value));

const ease = value => value < .5 ? 4 * value ** 3 : 1 - (-2 * value + 2) ** 3 / 2;

export const INTRO_DURATION = 5150;

export class IntroSequence {
    start(now) {
        this.started = now;
        this.pausedAt = null;
        this.active = true;
    }
    pause(now) {
        if (this.active && this.pausedAt == null) this.pausedAt = now;
    }
    resume(now) {
        if (this.pausedAt != null) {
            this.started += now - this.pausedAt;
            this.pausedAt = null;
        }
    }
    elapsed(now) {
        return Math.max(0, (this.pausedAt ?? now) - this.started);
    }
    skip() {
        this.active = false;
        this.pausedAt = null;
    }
    sample(now) {
        const elapsed = this.elapsed(now);
        return {
            elapsed: elapsed,
            complete: elapsed >= INTRO_DURATION,
            dial: clamp(elapsed / 1500),
            dialAlpha: 1 - clamp((elapsed - 1750) / 700),
            threads: clamp((elapsed - 2e3) / 1500)
        };
    }
    node(index, count, rank, now) {
        const elapsed = this.elapsed(now), revealAt = index / Math.max(1, count) * 1500, delay = rank / Math.max(1, count - 1) * 900;
        return {
            alpha: clamp((elapsed - revealAt) / 180),
            travel: ease(clamp((elapsed - 1750 - delay) / 2300))
        };
    }
}