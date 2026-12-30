#include "registry.h"

#include <ctype.h>
#include <stdarg.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

int registry_init(registry *r)
{
    memset(r, 0, sizeof *r);
    list_init(&r->log);
    if (hash_init(&r->course_index, 64) != 0 || hash_init(&r->student_index, 64) != 0 ||
        stack_init(&r->undo, 16) != 0 || !(r->search = trie_new()))
        return -1;
    return 0;
}

void registry_free(registry *r)
{
    for (int i = 0; i < r->nc; i++) {
        for (size_t k = 0; k < r->c[i].waitlist.len; k++)
            free(r->c[i].waitlist.items[k]);
        ixheap_free(&r->c[i].waitlist);
    }
    for (int i = 0; i < r->ns; i++) {
        free(r->s[i].done);
        free(r->s[i].plan);
        list_free(&r->s[i].courses, NULL);
    }
    free(r->c);
    free(r->s);
    free(r->edits);
    hash_free(&r->course_index);
    hash_free(&r->student_index);
    tree_free(r->catalog);
    trie_free(r->search);
    dag_free(&r->g);
    stack_free(&r->undo);
    list_free(&r->log, free);
    memset(r, 0, sizeof *r);
}

int registry_reload(registry *r, const char *path, char *err, size_t errlen)
{
    registry next;
    if (registry_init(&next) != 0) {
        snprintf(err, errlen, "out of memory");
        registry_free(&next);
        return -1;
    }
    if (registry_load(&next, path, err, errlen) != 0) {
        registry_free(&next);
        return -1;
    }
    /* seed registrations are the starting state, not news */
    list_free(&next.log, free);
    next.log_seq = 0;
    registry_free(r);
    *r = next;   /* nothing inside points back at the struct itself */
    return 0;
}

void registry_log(registry *r, const char *kind, const char *fmt, ...)
{
    log_entry *e = malloc(sizeof *e);
    if (!e)
        return;
    e->seq = ++r->log_seq;
    snprintf(e->kind, sizeof e->kind, "%s", kind);
    va_list ap;
    va_start(ap, fmt);
    vsnprintf(e->text, sizeof e->text, fmt, ap);
    va_end(ap);
    if (list_append(&r->log, e) != 0) {
        free(e);
        return;
    }
    if (r->log.len > LOG_CAP)
        free(list_pop_front(&r->log));
}

int registry_course(const registry *r, const char *code)
{
    intptr_t v = code ? (intptr_t)hash_get(&r->course_index, code) : 0;
    return v ? (int)v - 1 : -1;
}

int registry_student(const registry *r, const char *id)
{
    intptr_t v = id ? (intptr_t)hash_get(&r->student_index, id) : 0;
    return v ? (int)v - 1 : -1;
}

int slots_clash(const course *a, const course *b)
{
    return (a->days & b->days) && a->start < b->start + b->len && b->start < a->start + a->len;
}

void days_text(int days, char *buf, size_t n)
{
    static const char *names[5] = { "Mon", "Tue", "Wed", "Thu", "Fri" };
    size_t used = 0;
    buf[0] = '\0';
    for (int d = 0; d < 5; d++)
        if (days & (1 << d))
            used += (size_t)snprintf(buf + used, used < n ? n - used : 0, "%s%s", used ? " " : "", names[d]);
}

int registry_is_enrolled(const registry *r, int s, int c)
{
    for (const list_node *n = r->s[s].courses.head; n; n = n->next)
        if ((intptr_t)n->data - 1 == c)
            return 1;
    return 0;
}

static wait_entry *find_wait(const registry *r, int s, int c)
{
    const ix_heap *h = &r->c[c].waitlist;
    for (size_t i = 0; i < h->len; i++) {
        wait_entry *w = (wait_entry *)h->items[i];
        if (w->student == s)
            return w;
    }
    return NULL;
}

int registry_wait_position(const registry *r, int s, int c)
{
    const wait_entry *me = find_wait(r, s, c);
    if (!me)
        return 0;
    int pos = 1;
    const ix_heap *h = &r->c[c].waitlist;
    for (size_t i = 0; i < h->len; i++)
        pos += h->items[i]->key < me->hn.key;
    return pos;
}

int registry_waitlist(const registry *r, int c, int *out, int max)
{
    const ix_heap *h = &r->c[c].waitlist;
    size_t k = max > 0 ? (size_t)max : 0;
    if (k > h->len)
        k = h->len;
    heap_node **top = malloc((k ? k : 1) * sizeof *top);
    if (!top)
        return 0;
    size_t n = ixheap_topk(h, top, k);
    for (size_t i = 0; i < n; i++)
        out[i] = ((wait_entry *)top[i])->student;
    free(top);
    return (int)n;
}

/* The rules, in the order a student would want to hear about them. */
int registry_check(const registry *r, int s, int c, reg_result *out)
{
    memset(out, 0, sizeof *out);
    out->clash = -1;
    if (s < 0 || s >= r->ns || !r->s[s].active)
        return out->code = R_NO_STUDENT;
    if (c < 0 || c >= r->nc)
        return out->code = R_NO_COURSE;
    const student *st = &r->s[s];
    const course *co = &r->c[c];
    if (st->done[c])
        return out->code = R_COMPLETED;
    if (registry_is_enrolled(r, s, c))
        return out->code = R_ENROLLED;
    if (find_wait(r, s, c))
        return out->code = R_WAITING;
    const int_vec *pre = &r->g.pre[c];
    for (int i = 0; i < pre->n; i++)
        if (!st->done[pre->v[i]] && out->nmissing < MISSING_MAX)
            out->missing[out->nmissing++] = pre->v[i];
    if (out->nmissing)
        return out->code = R_PREREQ;
    for (const list_node *n = st->courses.head; n; n = n->next) {
        int other = (int)((intptr_t)n->data - 1);
        if (slots_clash(co, &r->c[other])) {
            out->clash = other;
            return out->code = R_CLASH;
        }
    }
    if (st->credits + co->credits > MAX_CREDITS)
        return out->code = R_CREDITS;
    return out->code = R_OK;
}

static int enroll(registry *r, int s, int c)
{
    if (list_append(&r->s[s].courses, (void *)(intptr_t)(c + 1)) != 0)
        return R_NOMEM;
    r->s[s].credits += r->c[c].credits;
    r->s[s].plan[c] = 0;
    r->c[c].enrolled++;
    return R_OK;
}

int registry_register(registry *r, int s, int c, reg_result *out)
{
    if (registry_check(r, s, c, out) != R_OK)
        return out->code;
    student *st = &r->s[s];
    course *co = &r->c[c];
    if (co->enrolled < co->capacity) {
        if ((out->code = enroll(r, s, c)) == R_OK)
            registry_log(r, "enrolled", "%s (%s) enrolled in %s, %d of %d seats taken", st->name, st->id,
                      co->code, co->enrolled, co->capacity);
        return out->code;
    }
    wait_entry *w = malloc(sizeof *w);
    if (!w)
        return out->code = R_NOMEM;
    w->student = s;
    w->hn.key = (long)(5 - st->year) * 1000000000L + ++r->wait_seq;
    if (ixheap_push(&co->waitlist, &w->hn) != 0) {
        free(w);
        return out->code = R_NOMEM;
    }
    st->plan[c] = 0;   /* asked for this term: no longer a plan for later */
    out->waitlisted = 1;
    out->position = registry_wait_position(r, s, c);
    registry_log(r, "waitlisted", "%s (%s, year %d) waitlisted for %s at position %d", st->name, st->id,
              st->year, co->code, out->position);
    return R_OK;
}

/* Hands free seats to the waitlist in priority order. A waiting student who
 * can no longer take the course (a new clash or the credit cap) is removed
 * and reported instead of blocking the line. */
static int promote(registry *r, int c, drop_result *dr)
{
    course *co = &r->c[c];
    int got = 0;
    while (co->enrolled < co->capacity && co->waitlist.len) {
        wait_entry *w = (wait_entry *)ixheap_pop(&co->waitlist);
        int s = w->student;
        free(w);
        reg_result chk;
        if (registry_check(r, s, c, &chk) != R_OK) {
            if (dr && dr->nskipped < 8) {
                dr->skipped[dr->nskipped] = s;
                dr->skip_reason[dr->nskipped++] = chk.code;
            }
            registry_log(r, "skipped", "%s removed from the %s waitlist: %s", r->s[s].name, co->code,
                      registry_strerror(chk.code));
            continue;
        }
        if (enroll(r, s, c) != R_OK)
            break;
        if (dr && dr->promoted < 0)
            dr->promoted = s;
        got++;
        registry_log(r, "promoted", "%s (%s) moved from the waitlist into %s", r->s[s].name, r->s[s].id, co->code);
    }
    return got;
}

int registry_drop(registry *r, int s, int c, drop_result *out)
{
    memset(out, 0, sizeof *out);
    out->promoted = -1;
    if (s < 0 || s >= r->ns || !r->s[s].active)
        return out->code = R_NO_STUDENT;
    if (c < 0 || c >= r->nc)
        return out->code = R_NO_COURSE;
    student *st = &r->s[s];
    course *co = &r->c[c];
    wait_entry *w = find_wait(r, s, c);
    if (w) {
        ixheap_remove(&co->waitlist, &w->hn);
        free(w);
        out->was_waiting = 1;
        registry_log(r, "left", "%s (%s) left the %s waitlist", st->name, st->id, co->code);
        return out->code = R_OK;
    }
    if (list_remove(&st->courses, (void *)(intptr_t)(c + 1)) != 0)
        return out->code = R_NOT_REGISTERED;
    st->credits -= co->credits;
    co->enrolled--;
    registry_log(r, "dropped", "%s (%s) dropped %s", st->name, st->id, co->code);
    promote(r, c, out);
    return out->code = R_OK;
}

int registry_set_capacity(registry *r, int c, int capacity, int *promoted)
{
    *promoted = 0;
    if (c < 0 || c >= r->nc)
        return R_NO_COURSE;
    if (capacity < 1 || capacity > CAPACITY_MAX || capacity < r->c[c].enrolled)
        return R_CAPACITY;
    int old = r->c[c].capacity;
    r->c[c].capacity = capacity;
    registry_log(r, "capacity", "%s capacity %d -> %d", r->c[c].code, old, capacity);
    *promoted = promote(r, c, NULL);
    return R_OK;
}

static int push_edit(registry *r, int add, int c, int req)
{
    if (r->nedits == r->cap_edits) {
        int cap = r->cap_edits ? r->cap_edits * 2 : 16;
        curriculum_edit *p = realloc(r->edits, (size_t)cap * sizeof *p);
        if (!p)
            return -1;
        r->edits = p;
        r->cap_edits = cap;
    }
    r->edits[r->nedits] = (curriculum_edit){ add, c, req };
    return stack_push(&r->undo, r->nedits++);
}

static int dag_code(int d)
{
    switch (d) {
    case DAG_OK: return R_OK;
    case DAG_EXISTS: return R_EXISTS;
    case DAG_CYCLE: return R_CYCLE;
    case DAG_SELF: return R_SELF;
    case DAG_MISSING: return R_NO_EDGE;
    default: return R_NOMEM;
    }
}

int registry_add_prereq(registry *r, int c, int req)
{
    if (c < 0 || c >= r->nc || req < 0 || req >= r->nc)
        return R_NO_COURSE;
    int rc = dag_code(dag_add(&r->g, c, req));
    if (rc == R_OK) {
        push_edit(r, 1, c, req);
        registry_log(r, "curriculum", "%s now requires %s", r->c[c].code, r->c[req].code);
    }
    return rc;
}

int registry_remove_prereq(registry *r, int c, int req)
{
    if (c < 0 || c >= r->nc || req < 0 || req >= r->nc)
        return R_NO_COURSE;
    int rc = dag_code(dag_remove(&r->g, c, req));
    if (rc == R_OK) {
        push_edit(r, 0, c, req);
        registry_log(r, "curriculum", "%s no longer requires %s", r->c[c].code, r->c[req].code);
    }
    return rc;
}

/* Pops the last curriculum edit and applies its inverse. Edits come off in
 * reverse order, so the graph is back to the state just after that edit and
 * its inverse is always valid. */
int registry_undo(registry *r, curriculum_edit *undone)
{
    int i;
    if (stack_pop(&r->undo, &i) != 0)
        return R_NO_UNDO;
    curriculum_edit e = r->edits[i];
    r->nedits = i;
    int rc = e.add ? dag_code(dag_remove(&r->g, e.course, e.req))
                   : dag_code(dag_add(&r->g, e.course, e.req));
    if (undone)
        *undone = e;
    if (rc == R_OK)
        registry_log(r, "undo", "Undid: %s %s %s", r->c[e.course].code,
                  e.add ? "requires" : "no longer requires", r->c[e.req].code);
    return rc;
}

int registry_search(const registry *r, const char *query, int *out, int max)
{
    unsigned char *hits = calloc((size_t)(r->nc ? r->nc : 1), 1);
    if (!hits)
        return 0;
    char token[32];
    int first = 1;
    const char *p = query;
    while (*p) {
        while (*p && !isalnum((unsigned char)*p))
            p++;
        size_t n = 0;
        while (*p && isalnum((unsigned char)*p)) {
            if (n + 1 < sizeof token)
                token[n++] = *p;
            p++;
        }
        if (!n)
            break;
        token[n] = '\0';
        int cnt;
        const int *ids = trie_prefix(r->search, token, &cnt);
        unsigned char *now = calloc((size_t)(r->nc ? r->nc : 1), 1);
        if (!now)
            break;
        for (int i = 0; i < cnt; i++)
            now[ids[i]] = 1;
        for (int c = 0; c < r->nc; c++)
            hits[c] = first ? now[c] : (unsigned char)(hits[c] && now[c]);
        free(now);
        first = 0;
    }
    int k = 0;
    for (int c = 0; !first && c < r->nc && k < max; c++)
        if (hits[c])
            out[k++] = c;
    free(hits);
    return k;
}

const char *registry_strerror(int code)
{
    switch (code) {
    case R_OK: return "ok";
    case R_NO_STUDENT: return "unknown student";
    case R_NO_COURSE: return "unknown course";
    case R_COMPLETED: return "already passed this course";
    case R_ENROLLED: return "already enrolled in this course";
    case R_WAITING: return "already on the waitlist for this course";
    case R_PREREQ: return "prerequisites not passed";
    case R_CLASH: return "timetable clash";
    case R_CREDITS: return "would exceed the 22 credit limit";
    case R_NOT_REGISTERED: return "not enrolled or waitlisted in this course";
    case R_CYCLE: return "that would make a prerequisite cycle";
    case R_SELF: return "a course cannot require itself";
    case R_EXISTS: return "that prerequisite already exists";
    case R_NO_EDGE: return "no such prerequisite";
    case R_NO_UNDO: return "nothing to undo";
    case R_CAPACITY: return "capacity must be 1 to 300 and not below current enrollment";
    case R_INVALID: return "a field is missing or invalid";
    case R_DUPLICATE: return "that id is already in use";
    case R_DEPENDENTS: return "other courses depend on it";
    case R_NOT_PASSED: return "not marked as passed";
    case R_TERM: return "term must be 1 to 8";
    case R_PLAN: return "that change would break the semester plan";
    case R_NOT_PLANNED: return "course is not in the plan";
    default: return "out of memory";
    }
}

static int split(char *line, char **f, int max)
{
    int n = 0;
    char *p = line;
    while (n < max) {
        f[n++] = p;
        p = strchr(p, '|');
        if (!p)
            break;
        *p++ = '\0';
    }
    return p ? -1 : n;
}

static int parse_int(const char *s, int lo, int hi, int *out)
{
    char *end;
    long v = strtol(s, &end, 10);
    if (end == s || *end || v < lo || v > hi)
        return -1;
    *out = (int)v;
    return 0;
}

int registry_parse_days(const char *s)
{
    int d = 0;
    for (; s && *s; s++) {
        const char *at = strchr("MTWRF", *s);
        if (!at)
            return -1;
        d |= 1 << (at - "MTWRF");
    }
    return d ? d : -1;
}

/* Grows every per-course array (graph, each student's passed and plan
 * flags) by one slot, then indexes the course in the hash table, the AVL
 * tree and the trie. */
static int append_course(registry *r, const course *co)
{
    if (r->nc == r->cap_c) {
        int cap = r->cap_c ? r->cap_c * 2 : 32;
        course *p = realloc(r->c, (size_t)cap * sizeof *p);
        if (!p)
            return -1;
        r->c = p;
        r->cap_c = cap;
    }
    int idx = r->nc;
    if (r->g.pre && dag_grow(&r->g, idx + 1) != 0)
        return -1;
    for (int i = 0; i < r->ns; i++) {
        unsigned char *d = realloc(r->s[i].done, (size_t)idx + 1);
        if (d)
            r->s[i].done = d;
        unsigned char *pl = realloc(r->s[i].plan, (size_t)idx + 1);
        if (pl)
            r->s[i].plan = pl;
        if (!d || !pl)
            return -1;
        r->s[i].done[idx] = 0;
        r->s[i].plan[idx] = 0;
    }
    r->c[idx] = *co;
    ixheap_init(&r->c[idx].waitlist);
    int dup;
    tree_node *root = avl_insert(r->catalog, r->c[idx].code, idx, &dup);
    char words[sizeof r->c[0].title + sizeof r->c[0].code + 1];
    snprintf(words, sizeof words, "%s %s", co->code, co->title);
    if (!root || hash_put(&r->course_index, r->c[idx].code, (void *)(intptr_t)(idx + 1)) != 0 ||
        trie_add_text(r->search, words, idx) != 0)
        return -1;
    r->catalog = root;
    r->nc++;
    return 0;
}

static int add_course(registry *r, char **f)
{
    course co;
    memset(&co, 0, sizeof co);
    if (strlen(f[1]) == 0 || strlen(f[1]) >= sizeof co.code || registry_course(r, f[1]) >= 0)
        return -1;
    snprintf(co.code, sizeof co.code, "%s", f[1]);
    snprintf(co.title, sizeof co.title, "%s", f[2]);
    if (parse_int(f[3], 1, 8, &co.credits) || parse_int(f[4], 1, CAPACITY_MAX, &co.capacity) ||
        (co.days = registry_parse_days(f[5])) < 0 || parse_int(f[6], 7, 20, &co.start) ||
        parse_int(f[7], 1, 4, &co.len) || co.start + co.len > 21)
        return -1;
    return append_course(r, &co);
}

/* Takes ownership of done; allocates the plan flags. */
static int append_student(registry *r, const char *id, const char *name, int year,
                          unsigned char *done, int *out)
{
    student st;
    memset(&st, 0, sizeof st);
    snprintf(st.id, sizeof st.id, "%s", id);
    snprintf(st.name, sizeof st.name, "%s", name);
    st.year = year;
    st.active = 1;
    st.done = done;
    list_init(&st.courses);
    if (!(st.plan = calloc((size_t)(r->nc ? r->nc : 1), 1))) {
        free(done);
        return -1;
    }
    if (r->ns == r->cap_s) {
        int cap = r->cap_s ? r->cap_s * 2 : 32;
        student *p = realloc(r->s, (size_t)cap * sizeof *p);
        if (!p) {
            free(st.done);
            free(st.plan);
            return -1;
        }
        r->s = p;
        r->cap_s = cap;
    }
    r->s[r->ns] = st;
    if (hash_put(&r->student_index, r->s[r->ns].id, (void *)(intptr_t)(r->ns + 1)) != 0) {
        free(st.done);   /* the slot is not counted yet, so registry_free would miss these */
        free(st.plan);
        return -1;
    }
    if (out)
        *out = r->ns;
    r->ns++;
    return 0;
}

static int add_student(registry *r, char **f)
{
    int year;
    if (strlen(f[1]) == 0 || strlen(f[1]) >= sizeof r->s[0].id || registry_student(r, f[1]) >= 0 ||
        parse_int(f[3], 1, 4, &year))
        return -1;
    unsigned char *done = calloc((size_t)(r->nc ? r->nc : 1), 1);
    if (!done)
        return -1;
    for (char *tok = strtok(f[4], ","); tok; tok = strtok(NULL, ",")) {
        int c = registry_course(r, tok);
        if (c < 0) {
            free(done);
            return -1;
        }
        done[c] = 1;
    }
    return append_student(r, f[1], f[2], year, done, NULL);
}

/* Two passes: courses first (the graph needs their count), then the rest. */
int registry_load(registry *r, const char *path, char *err, size_t errlen)
{
    FILE *fp = fopen(path, "r");
    if (!fp) {
        snprintf(err, errlen, "cannot open %s", path);
        return -1;
    }
    char line[4096];
    int rc = 0;
    for (int pass = 0; pass < 2 && rc == 0; pass++) {
        rewind(fp);
        int lineno = 0;
        while (rc == 0 && fgets(line, sizeof line, fp)) {
            lineno++;
            if (!strchr(line, '\n') && !feof(fp)) {
                snprintf(err, errlen, "%s:%d: line too long", path, lineno);
                rc = -1;
                break;
            }
            line[strcspn(line, "\r\n")] = '\0';
            if (!line[0] || line[0] == '#')
                continue;
            char *f[8];
            int n = split(line, f, 8);
            int is_course = n >= 1 && strcmp(f[0], "C") == 0;
            if (is_course != (pass == 0))
                continue;
            const char *why = NULL;
            if (pass == 0) {
                if (n != 8 || add_course(r, f) != 0)
                    why = "bad course record";
            } else if (n == 3 && strcmp(f[0], "P") == 0) {
                int code = registry_add_prereq(r, registry_course(r, f[1]), registry_course(r, f[2]));
                if (code != R_OK)
                    why = registry_strerror(code);
            } else if (n == 5 && strcmp(f[0], "S") == 0) {
                if (add_student(r, f) != 0)
                    why = "bad student record";
            } else if (n == 3 && strcmp(f[0], "E") == 0) {
                reg_result res;
                if (registry_register(r, registry_student(r, f[1]), registry_course(r, f[2]), &res) != R_OK)
                    why = registry_strerror(res.code);
            } else {
                why = "unknown record";
            }
            if (why) {
                snprintf(err, errlen, "%s:%d: %s", path, lineno, why);
                rc = -1;
            }
        }
        if (pass == 0 && rc == 0 && !r->g.pre && dag_init(&r->g, r->nc) != 0)
            rc = -1;
    }
    fclose(fp);
    if (rc == 0 && r->nc == 0) {
        snprintf(err, errlen, "%s: no courses", path);
        rc = -1;
    }
    /* the loaded file is the baseline: its prerequisites are not undoable */
    r->undo.len = 0;
    r->nedits = 0;
    return rc;
}

/* Well-formed UTF-8 of 1 to max_chars characters, without control characters
 * and not all spaces. Limits count characters so that every script gets the
 * same room. */
static int valid_text(const char *s, int max_chars)
{
    static const unsigned smallest[4] = { 0, 0x80, 0x800, 0x10000 };
    const unsigned char *p = (const unsigned char *)s;
    int chars = 0, visible = 0;
    while (*p) {
        unsigned cp;
        int extra;
        if (*p < 0x80) { cp = *p; extra = 0; }
        else if ((*p & 0xE0) == 0xC0) { cp = *p & 0x1F; extra = 1; }
        else if ((*p & 0xF0) == 0xE0) { cp = *p & 0x0F; extra = 2; }
        else if ((*p & 0xF8) == 0xF0) { cp = *p & 0x07; extra = 3; }
        else return 0;
        p++;
        for (int i = 0; i < extra; i++, p++) {
            if ((*p & 0xC0) != 0x80)   /* also catches a string that ends early */
                return 0;
            cp = (cp << 6) | (*p & 0x3F);
        }
        if (cp < smallest[extra] || cp > 0x10FFFF || (cp >= 0xD800 && cp <= 0xDFFF) ||
            cp < 0x20 || (cp >= 0x7F && cp < 0xA0))
            return 0;
        visible |= cp != ' ';
        if (++chars > max_chars)
            return 0;
    }
    return visible;
}

static int valid_token(const char *s, size_t max)
{
    size_t n = strlen(s);
    if (n == 0 || n >= max)
        return 0;
    for (size_t i = 0; i < n; i++)
        if (!isalnum((unsigned char)s[i]) && s[i] != '-' && s[i] != '_')
            return 0;
    return 1;
}

/* Ids follow the catalog's pattern: admission year, department, serial,
 * e.g. 24CS007 for the next first-year student. Returns -1 when all 1000
 * serials of that year are taken, so the caller can ask for an explicit id. */
static int next_student_id(const registry *r, int year, char *out, size_t n)
{
    char prefix[8];
    snprintf(prefix, sizeof prefix, "%02dCS", 25 - year);
    long serial = 0;
    for (int i = 0; i < r->ns; i++)
        if (strncmp(r->s[i].id, prefix, 4) == 0) {
            char *end;
            long v = strtol(r->s[i].id + 4, &end, 10);
            if (*end == '\0' && v > serial && v < 1000)
                serial = v;
        }
    for (int tries = 0; tries < 1000; tries++) {
        snprintf(out, n, "%s%03ld", prefix, ++serial % 1000);
        if (registry_student(r, out) < 0)
            return 0;
    }
    return -1;
}

int registry_add_student(registry *r, const char *id, const char *name, int year,
                         const int *passed, int npassed, int *out)
{
    char auto_id[16];
    r->detail[0] = '\0';
    if (!name || !valid_text(name, NAME_MAX_CHARS)) {
        snprintf(r->detail, sizeof r->detail, "name must be 1 to 47 characters");
        return R_INVALID;
    }
    if (year < 1 || year > 4) {
        snprintf(r->detail, sizeof r->detail, "year must be 1 to 4");
        return R_INVALID;
    }
    if (id && *id) {
        if (!valid_token(id, sizeof r->s[0].id)) {
            snprintf(r->detail, sizeof r->detail, "student id must be 1 to 15 letters, digits, '-' or '_'");
            return R_INVALID;
        }
        if (registry_student(r, id) >= 0) {
            snprintf(r->detail, sizeof r->detail, "student id %s is already in use", id);
            return R_DUPLICATE;
        }
    } else {
        if (next_student_id(r, year, auto_id, sizeof auto_id) != 0) {
            snprintf(r->detail, sizeof r->detail, "no free student id left for year %d; give one", year);
            return R_DUPLICATE;
        }
        id = auto_id;
    }
    unsigned char *done = calloc((size_t)(r->nc ? r->nc : 1), 1);
    if (!done)
        return R_NOMEM;
    for (int i = 0; i < npassed; i++) {
        if (passed[i] < 0 || passed[i] >= r->nc) {
            free(done);
            return R_NO_COURSE;
        }
        done[passed[i]] = 1;
    }
    /* a record has to make sense: nothing passed before its prerequisites */
    for (int c = 0; c < r->nc; c++) {
        if (!done[c])
            continue;
        for (int i = 0; i < r->g.pre[c].n; i++) {
            int p = r->g.pre[c].v[i];
            if (!done[p]) {
                snprintf(r->detail, sizeof r->detail, "%s is marked passed but its prerequisite %s is not",
                         r->c[c].code, r->c[p].code);
                free(done);
                return R_PREREQ;
            }
        }
    }
    int idx;
    if (append_student(r, id, name, year, done, &idx) != 0)
        return R_NOMEM;
    registry_log(r, "student", "%s (%s, year %d) added with %d passed courses", r->s[idx].name,
                 r->s[idx].id, year, npassed);
    if (out)
        *out = idx;
    return R_OK;
}

int registry_remove_student(registry *r, int s, int *promoted)
{
    *promoted = 0;
    if (s < 0 || s >= r->ns || !r->s[s].active)
        return R_NO_STUDENT;
    student *st = &r->s[s];
    for (int c = 0; c < r->nc; c++) {
        wait_entry *w = find_wait(r, s, c);
        if (w) {
            ixheap_remove(&r->c[c].waitlist, &w->hn);
            free(w);
        }
    }
    while (st->courses.head) {
        drop_result d;
        registry_drop(r, s, (int)((intptr_t)st->courses.head->data - 1), &d);
        *promoted += d.promoted >= 0;
    }
    registry_log(r, "removed", "%s (%s) removed; seats released", st->name, st->id);
    hash_remove(&r->student_index, st->id);
    memset(st->plan, 0, (size_t)r->nc);
    st->active = 0;
    return R_OK;
}

int registry_set_passed(registry *r, int s, int c, int passed)
{
    r->detail[0] = '\0';
    if (s < 0 || s >= r->ns || !r->s[s].active)
        return R_NO_STUDENT;
    if (c < 0 || c >= r->nc)
        return R_NO_COURSE;
    student *st = &r->s[s];
    const char *code = r->c[c].code;
    if (!passed) {
        if (!st->done[c])
            return R_NOT_PASSED;
        const int_vec *post = &r->g.post[c];
        for (int i = 0; i < post->n; i++) {
            int d = post->v[i];
            const char *how = st->done[d] ? "marked passed"
                              : registry_is_enrolled(r, s, d) ? "being taken this term"
                              : find_wait(r, s, d) ? "on this student's waitlist" : NULL;
            if (how) {
                snprintf(r->detail, sizeof r->detail, "%s is %s and requires %s", r->c[d].code, how, code);
                return R_DEPENDENTS;
            }
        }
        st->done[c] = 0;
        registry_log(r, "record", "%s: %s no longer marked passed", st->name, code);
        return R_OK;
    }
    if (st->done[c])
        return R_COMPLETED;
    if (registry_is_enrolled(r, s, c)) {
        snprintf(r->detail, sizeof r->detail, "%s is being taken this term; drop it first", code);
        return R_ENROLLED;
    }
    if (find_wait(r, s, c)) {
        snprintf(r->detail, sizeof r->detail, "leave the %s waitlist first", code);
        return R_WAITING;
    }
    size_t used = 0;
    const int_vec *pre = &r->g.pre[c];
    for (int i = 0; i < pre->n && used < sizeof r->detail; i++) {
        int p = pre->v[i];
        if (!st->done[p])
            used += (size_t)snprintf(r->detail + used, sizeof r->detail - used, "%s%s",
                                     used ? ", " : "pass these first: ", r->c[p].code);
    }
    if (used)
        return R_PREREQ;
    st->done[c] = 1;
    st->plan[c] = 0;
    registry_log(r, "record", "%s: %s marked passed", st->name, code);
    return R_OK;
}

int registry_add_course(registry *r, const course_spec *sp, int *out)
{
    r->detail[0] = '\0';
    const char *code = sp->code ? sp->code : "";
    int code_ok = strlen(code) == 5 && isupper((unsigned char)code[0]) && isupper((unsigned char)code[1]) &&
                  code[2] >= '1' && code[2] <= '4' && isdigit((unsigned char)code[3]) &&
                  isdigit((unsigned char)code[4]);
    const char *why = NULL;
    if (!code_ok)
        why = "code must be two capital letters and three digits, the first 1 to 4 (e.g. CS305)";
    else if (!sp->title || !valid_text(sp->title, TITLE_MAX_CHARS))
        why = "title must be 1 to 63 characters";
    else if (sp->credits < 1 || sp->credits > 8)
        why = "credits must be 1 to 8";
    else if (sp->capacity < 1 || sp->capacity > CAPACITY_MAX)
        why = "seats must be 1 to 300";
    else if (sp->days < 1 || sp->days > 31)
        why = "pick at least one weekday";
    else if (sp->start < 7 || sp->start > 20 || sp->len < 1 || sp->len > 4 || sp->start + sp->len > 21)
        why = "class must start between 07:00 and 20:00, last 1 to 4 hours and end by 21:00";
    if (why) {
        snprintf(r->detail, sizeof r->detail, "%s", why);
        return R_INVALID;
    }
    if (registry_course(r, code) >= 0) {
        snprintf(r->detail, sizeof r->detail, "course %s already exists", code);
        return R_DUPLICATE;
    }
    course co;
    memset(&co, 0, sizeof co);
    snprintf(co.code, sizeof co.code, "%s", code);
    snprintf(co.title, sizeof co.title, "%s", sp->title);
    co.credits = sp->credits;
    co.capacity = sp->capacity;
    co.days = sp->days;
    co.start = sp->start;
    co.len = sp->len;
    if (append_course(r, &co) != 0)
        return R_NOMEM;
    registry_log(r, "course", "%s %s added: %d credits, %d seats", co.code, co.title, co.credits, co.capacity);
    if (out)
        *out = r->nc - 1;
    return R_OK;
}
