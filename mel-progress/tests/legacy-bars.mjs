// TEST FIXTURE ONLY. The mod has no tool that builds a bar from stages any more (its bars come from the session's task
// list), but most harness cases need a several-stage bar and move it with short ops (next, done, active, failed, state).
// This is the old plan_progress builder, copied as it was in plan-progress 1.0.0 and transpiled, so those cases keep
// building their bars exactly as they were written. Nothing here is shipped, and nothing in it is tested for itself.
const STATUSES = ['pending', 'active', 'done', 'error', 'skipped'];
const resting = new Set();
// the cut drops half a character left at the edge (an emoji is two UTF-16 units). Control characters go first: an
// ESC or a C1 code would reach the terminal as a command (colour, cursor), and U+FFFE/U+FFFF are no text at all
const str = (v, max = 120) => typeof v === 'string'
    ? v
        .replace(/\s+/g, ' ')
        .replace(/[\u0000-\u001F\u007F-\u009F\uFFFE\uFFFF]/g, '')
        .trim()
        .slice(0, max)
        .replace(/[\uD800-\uDBFF]$/, '')
        .trimEnd()
    : '';
const status = (v) => (STATUSES.includes(v) ? v : 'pending');
const list = (v) => (Array.isArray(v) ? v.filter(x => x && typeof x === 'object') : []);
const isFinished = (s) => s === 'done' || s === 'skipped';
const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
// short updates: {next:true}, {done:[titles]}, {active:title}, {failed:title} against the stored plan;
// titles it cannot find come back in missing, so the call is refused instead of passing as a success
function applyOps(stages, input, now) {
    const next = stages.map(s => ({ ...s, steps: s.steps.map(st => ({ ...st })) }));
    const steps = next.flatMap(s => s.steps);
    const missing = [];
    // a step finishing now remembers when, for the time its checkpoint shows
    const finish = (st) => {
        if (!isFinished(st.status))
            Object.assign(st, { status: 'done', doneAt: now });
    };
    // a step opened again forgets when it was finished, so its checkpoint shows no stale time
    const reopen = (st, to) => {
        st.status = to;
        delete st.doneAt;
    };
    // a title used twice means the one still open
    const find = (title) => {
        const found = steps.find(st => same(st.title, title) && !isFinished(st.status)) ?? steps.find(st => same(st.title, title));
        if (!found)
            missing.push(title);
        return found;
    };
    if (input.next === true) {
        const at = steps.findIndex(st => st.status === 'active') >= 0 ? steps.findIndex(st => st.status === 'active') : steps.findIndex(st => !isFinished(st.status));
        const cur = steps[at];
        if (cur)
            finish(cur);
        // past the last step, work goes back to one left open earlier; a call that names the new step itself picks it,
        // so a step jumped over is not finished on the way
        const following = steps.slice(at + 1).find(st => st.status === 'pending') ?? steps.find(st => st.status === 'pending');
        if (following && typeof input.active !== 'string')
            following.status = 'active';
    }
    let lastDone = -1;
    for (const t of Array.isArray(input.done) ? input.done : []) {
        const st = typeof t === 'string' ? find(t) : undefined;
        if (st?.status === 'active')
            lastDone = steps.indexOf(st);
        if (st)
            finish(st);
    }
    // finishing the step in progress moves on, as next does, unless the call names the new one itself
    if (lastDone >= 0 && typeof input.active !== 'string' && !steps.some(st => st.status === 'active')) {
        const following = steps.slice(lastDone + 1).find(st => st.status === 'pending') ?? steps.find(st => st.status === 'pending');
        if (following)
            following.status = 'active';
    }
    const active = typeof input.active === 'string' ? find(input.active) : undefined;
    if (active) {
        const at = steps.indexOf(active);
        steps.forEach((st, i) => {
            if (st.status === 'active' && i !== at) {
                if (i < at)
                    finish(st);
                else
                    st.status = 'pending';
            }
        });
        reopen(active, 'active');
    }
    const failed = typeof input.failed === 'string' ? find(input.failed) : undefined;
    if (failed)
        reopen(failed, 'error');
    return { stages: next, missing };
}
// steps may arrive as plain strings, a stage may call its name "title", and a flat list may come as top-level "steps"
const asSteps = (v) => (Array.isArray(v) ? v.map(x => (typeof x === 'string' ? { title: x } : x)).filter(x => x && typeof x === 'object') : []);
// the new bar, or the refusal for a call that names steps the bar does not have
function normalize(input, prev, now, id) {
    const sentStages = list(input.stages).length > 0 ? list(input.stages) : asSteps(input.steps).length > 0 ? [{ name: str(input.title, 80) || 'Tasks', steps: input.steps }] : [];
    const sent = sentStages
        .map(s => ({
        name: str(s.name, 80) || str(s.title, 80) || 'Stage',
        steps: asSteps(s.steps).map(st => ({
            title: str(st.title) || 'Step',
            status: status(st.status),
            substeps: asSteps(st.substeps).map(sub => ({ title: str(sub.title) || '…', status: status(sub.status) })),
        })),
    }))
        .filter(s => s.steps.length > 0);
    const isPartial = sent.length === 0 && prev !== null;
    // the next task under a finished bar's id carries nothing of the last one over; the same plan grown by a step does
    const was = prev && !isPartial && isNextTask(prev, str(input.title, 400), sent) ? null : prev;
    // a resent plan keeps what was finished; short ops sent along with it apply on top
    const base = isPartial ? prev.stages : pointAt(was ? carryDone(sent, was.stages) : sent);
    const { stages, missing } = applyOps(base, input, now);
    if (missing.length > 0 && base.length > 0) {
        const titles = stages.flatMap(s => s.steps.map(st => st.title)).join(', ');
        return `plan_progress: "${id}" has no step ${missing.map(t => `"${str(t, 60)}"`).join(', ')}. Its steps: ${str(titles, 400)}`;
    }
    const title = str(input.title, 80) || prev?.title || 'Plan';
    const steps = stages.flatMap(s => s.steps);
    const isAllDone = steps.length > 0 && steps.every(s => isFinished(s.status));
    const asked = input.state;
    const failedNow = typeof input.failed === 'string';
    const state = ['running', 'needs_input', 'error', 'done'].includes(asked) ? asked : isAllDone ? 'done' : failedNow ? 'error' : 'running';
    return {
        id,
        title,
        kind: input.kind === 'todo' || (isPartial && prev?.kind === 'todo') ? 'todo' : 'plan',
        stages,
        state,
        note: str(input.note, 160) || null,
        startedAt: was ? was.startedAt : now,
        endedAt: state === 'done' ? (was?.endedAt ?? now) : null,
        ...(prev && !was ? afresh(prev) : {}),
    };
}
// a whole plan sent to a finished bar: another task when it has another title or leaves out a step the last one
// finished. One that keeps the title and every finished step is the plan grown after it finished ("also commit it"),
// which the rules tell Claude to resend under the same id. The same plan sent again with no statuses (at most its
// first step active), bringing no step the bar did not have, is a new run of it ("deploy again", the plan approved a
// second time): carried over, it would be finished from the start, its time counting the first run and the gap. A
// later step sent active, or any sent done, is a redo of that step and carries over
function isNextTask(prev, title, stages) {
    if (prev.state !== 'done')
        return false;
    // a title is stored cut at 80, and a plan-mode one without its markdown, links and list marker, cut after that: the
    // same title resent either way, with them or without, is still the same plan
    const sentAs = [str(title, 80), str(clean(title), 80)];
    const keptAs = [prev.title, clean(prev.title)];
    if (title && !sentAs.some(a => keptAs.some(b => same(a, b))))
        return true;
    const key = (st) => st.title.trim().toLowerCase();
    const steps = stages.flatMap(s => s.steps);
    const sent = new Set(steps.map(key));
    const finished = prev.stages.flatMap(s => s.steps).filter(st => isFinished(st.status));
    if (finished.length === 0 || finished.some(st => !sent.has(key(st))))
        return true;
    const left = new Map();
    for (const st of prev.stages.flatMap(s => s.steps))
        left.set(key(st), (left.get(key(st)) ?? 0) + 1);
    const isGrown = steps.some(st => {
        const n = left.get(key(st)) ?? 0;
        left.set(key(st), n - 1);
        return n <= 0;
    });
    return !isGrown && steps.length > 0 && steps.every((st, i) => st.status === 'pending' || (st.status === 'active' && i === 0));
}
// what the next task under a finished bar's id keeps of the last one's strips: only agents still at work (a failed
// strip of the last task would otherwise stay under the new one for good); the fold starts over. A teammate resting
// between its turns stays too, and with nothing at work beside it, it folds away when its batch did
function afresh(prev) {
    const agents = keepStrips(prev.agents ?? [], a => a.state === 'running' || a.state === 'waiting' || resting.has(a.id));
    const isOver = agents.length > 0 && agents.every(a => a.state === 'done' || a.state === 'error');
    return { agents, agentsDoneAt: isOver ? (prev.agentsDoneAt ?? null) : null, isFolded: false };
}
// the strips that stay, in order: one whose parent strip goes moves up under its nearest ancestor that stays, or to
// the top, never drawn under a row that is no longer there
function keepStrips(agents, isKept) {
    // the depth a child of the latest strip at each depth goes to: under it, or where it stood when it goes itself
    const childAt = [];
    return agents.flatMap(a => {
        const depth = a.depth > 0 ? (childAt[a.depth - 1] ?? 0) : 0;
        const keep = isKept(a);
        childAt.length = a.depth;
        childAt[a.depth] = keep ? depth + 1 : depth;
        return keep ? [depth === a.depth ? a : { ...a, depth }] : [];
    });
}
// a resent plan keeps what is finished: a step sent as pending under a title that was done stays done
// a title used twice: each finished step carries over to one resent step of that title, in order
function carryDone(stages, before) {
    const finished = new Map();
    for (const st of before.flatMap(s => s.steps).filter(st => isFinished(st.status))) {
        const key = st.title.trim().toLowerCase();
        finished.set(key, [...(finished.get(key) ?? []), st]);
    }
    return stages.map(s => ({
        ...s,
        steps: s.steps.map(st => {
            const queue = finished.get(st.title.trim().toLowerCase());
            const was = queue?.[0];
            if (!queue || !was || !(st.status === 'pending' || st.status === was.status))
                return st;
            queue.shift();
            return { ...st, status: was.status, doneAt: was.doneAt };
        }),
    }));
}
// with nothing in progress, the first open step is the current one
function pointAt(stages) {
    const steps = stages.flatMap(s => s.steps);
    if (steps.some(st => st.status === 'active' || st.status === 'error'))
        return stages;
    const first = steps.find(st => st.status === 'pending');
    return stages.map(s => ({ ...s, steps: s.steps.map(st => (st === first ? { ...st, status: 'active' } : st)) }));
}
const clean = (s) => s
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*_`]/g, '')
    .replace(/^\s*(\d+[.)]|[-*+]|\[[ xX]\])\s+/, '')
    .replace(/^(\d+[.)]|\[[ xX]\])\s+/, '')
    .trim();
const slug = (s) => s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-/, '')
    .slice(0, 40)
    .replace(/[\uD800-\uDBFF]$/, '')
    // after the cut, which can end on a separator
    .replace(/-$/, '');
// pos counts the finished steps wherever they are; the current step is the active one, else the first still open
function where(p) {
    const steps = p.stages.flatMap((s, i) => s.steps.map((step, j) => ({ i, j, step })));
    const pos = p.state === 'done' ? steps.length : steps.filter(x => isFinished(x.step.status)).length;
    const cur = p.state === 'done' ? undefined : (steps.find(x => x.step.status === 'active') ?? steps.find(x => !isFinished(x.step.status)));
    const stage = (cur ?? steps[steps.length - 1])?.i ?? 0;
    return { pos, total: steps.length, stage, step: cur ? cur.j + 1 : (p.stages[stage]?.steps.length ?? 0), stageSize: p.stages[stage]?.steps.length ?? 0 };
}
export {};

export { normalize, slug, where, str }
