#include <math.h>
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <time.h>

#include "bench.h"
#include "export.h"
#include "http.h"
#include "import.h"
#include "json.h"
#include "plan.h"
#include "registry.h"
#include "roster.h"

typedef struct {
    registry r;
    const char *path;
} app;

static volatile sig_atomic_t stop_flag = 0;

static void on_signal(int sig)
{
    (void)sig;
    stop_flag = 1;
}

static const char *reason_key(int code)
{
    static const char *keys[] = { "ok", "no_student", "no_course", "completed", "enrolled", "waiting",
                                  "prereq", "clash", "credits", "not_registered", "cycle", "self",
                                  "exists", "no_edge", "no_undo", "capacity", "invalid", "duplicate",
                                  "dependents", "not_passed", "term", "plan", "not_planned", "program", "choice",
                                  "semester", "nomem" };
    return code >= 0 && code <= R_NOMEM ? keys[code] : "error";
}

static int status_for(int code)
{
    switch (code) {
    case R_NO_STUDENT: case R_NO_COURSE: return 404;
    case R_COMPLETED: case R_ENROLLED: case R_WAITING: case R_EXISTS:
    case R_NOT_REGISTERED: case R_NO_UNDO: case R_DUPLICATE: case R_DEPENDENTS:
    case R_NOT_PASSED: case R_NOT_PLANNED: case R_CHOICE: return 409;
    case R_NOMEM: return 500;
    default: return 422;
    }
}

static void codes(sbuf *b, const registry *r, const int *idx, int n)
{
    sb_putc(b, '[');
    for (int i = 0; i < n; i++) {
        if (i)
            sb_putc(b, ',');
        json_str(b, r->c[idx[i]].code);
    }
    sb_putc(b, ']');
}

static void write_course(sbuf *b, const registry *r, int c, const int *level)
{
    const course *co = &r->c[c];
    char days[32];
    days_text(co->days, days, sizeof days);
    sb_puts(b, "{\"code\":");
    json_str(b, co->code);
    sb_puts(b, ",\"title\":");
    json_str(b, co->title);
    sb_printf(b, ",\"credits\":%d,\"capacity\":%d,\"enrolled\":%d,\"waiting\":%zu,\"daysMask\":%d,"
                 "\"start\":%d,\"len\":%d,\"level\":%d,\"days\":",
              co->credits, co->capacity, co->enrolled, co->waitlist.len, co->days, co->start, co->len,
              level ? level[c] : 0);
    json_str(b, days);
    sb_printf(b, ",\"semester\":%d,\"ltp\":[%d,%d,%d]", co->semester, co->ltp[0], co->ltp[1], co->ltp[2]);
    sb_puts(b, ",\"prereqs\":");
    codes(b, r, r->g.pre[c].v, r->g.pre[c].n);
    sb_putc(b, '}');
}

static int *levels(const registry *r)
{
    int *lv = malloc((size_t)(r->nc ? r->nc : 1) * sizeof *lv);
    if (lv)
        dag_levels(&r->g, lv);
    return lv;
}

typedef struct {
    sbuf *b;
    const registry *r;
    const int *level;
    int year, semester, program, first;
} list_ctx;

static void emit_course(const tree_node *n, void *p)
{
    list_ctx *x = p;
    const course *co = &x->r->c[n->value];
    if (x->year && (strlen(co->code) < 3 || co->code[2] != '0' + x->year))
        return;
    if ((x->semester && co->semester != x->semester) ||
        (x->program >= 0 && registry_row(x->r, x->program, n->value) < 0))
        return;
    if (!x->first)
        sb_putc(x->b, ',');
    x->first = 0;
    write_course(x->b, x->r, n->value, x->level);
}

/* No query: an in-order walk of the AVL tree, limited to a department's key
 * range when one is given. With a query: trie matches, still in code order. */
static void get_courses(app *a, const http_request *req, http_response *res)
{
    char q[96] = "", dept[8] = "", year[4] = "", sem[4] = "", prog[8] = "";
    http_query_param(req->query, "q", q, sizeof q);
    http_query_param(req->query, "dept", dept, sizeof dept);
    http_query_param(req->query, "year", year, sizeof year);
    http_query_param(req->query, "semester", sem, sizeof sem);
    http_query_param(req->query, "program", prog, sizeof prog);
    int semester = sem[0] ? atoi(sem) : 0, program = prog[0] ? registry_program(&a->r, prog) : -1;
    if (semester < 0 || semester > MAX_SEMESTER || (prog[0] && program < 0)) {
        http_error(res, 422, "semester must be 1 to 8 and program one of the listed codes");
        return;
    }
    int y = year[0] ? atoi(year) : 0;
    if (y < 0 || y > 4 || strlen(dept) > 4) {
        http_error(res, 422, "year must be 1 to 4 and dept at most 4 letters");
        return;
    }
    int *lv = levels(&a->r);
    sbuf *b = &res->body;
    list_ctx x = { b, &a->r, lv, y, semester, program, 1 };
    res->status = 200;
    sb_putc(b, '[');
    if (q[0]) {
        int *ids = malloc((size_t)(a->r.nc ? a->r.nc : 1) * sizeof *ids);
        int n = ids ? registry_search(&a->r, q, ids, a->r.nc) : 0;
        for (int i = 0; i < n; i++) {
            tree_node fake = { a->r.c[ids[i]].code, ids[i], 1, NULL, NULL };
            if (!dept[0] || strncmp(a->r.c[ids[i]].code, dept, strlen(dept)) == 0)
                emit_course(&fake, &x);
        }
        free(ids);
    } else {
        char hi[sizeof dept + 1];
        snprintf(hi, sizeof hi, "%s\x7f", dept);
        tree_range(a->r.catalog, dept, hi, emit_course, &x);
    }
    sb_putc(b, ']');
    free(lv);
}

static const char *program_code(const registry *r, int s)
{
    return r->s[s].program >= 0 ? r->p[r->s[s].program].code : "";
}

static const char *section_text(const registry *r, int s, char out[2])
{
    out[0] = r->s[s].section ? (char)('A' + r->s[s].section - 1) : '\0';
    out[1] = '\0';
    return out;
}

static void write_people(sbuf *b, const registry *r, const int *who, int n, int with_pos)
{
    sb_putc(b, '[');
    for (int i = 0; i < n; i++) {
        const student *s = &r->s[who[i]];
        sb_puts(b, i ? ",{\"id\":" : "{\"id\":");
        json_str(b, s->id);
        sb_puts(b, ",\"name\":");
        json_str(b, s->name);
        sb_printf(b, ",\"year\":%d,\"program\":", s->year);
        json_str(b, program_code(r, who[i]));
        char sec[2];
        sb_puts(b, ",\"section\":");
        json_str(b, section_text(r, who[i], sec));
        if (with_pos)
            sb_printf(b, ",\"position\":%d", i + 1);
        sb_putc(b, '}');
    }
    sb_putc(b, ']');
}

static void get_course(app *a, int c, http_response *res)
{
    const registry *r = &a->r;
    int *lv = levels(r);
    int *buf = malloc((size_t)(r->ns + r->nc + 1) * sizeof *buf);
    unsigned char *mark = malloc((size_t)r->nc + 1);
    if (!lv || !buf || !mark) {
        free(lv);
        free(buf);
        free(mark);
        http_error(res, 500, "out of memory");
        return;
    }
    sbuf *b = &res->body;
    res->status = 200;
    sb_puts(b, "{\"course\":");
    write_course(b, r, c, lv);
    sb_puts(b, ",\"unlocks\":");
    codes(b, r, r->g.post[c].v, r->g.post[c].n);
    sb_puts(b, ",\"programs\":[");
    for (int p = 0, first = 1; p < r->np; p++) {
        if (registry_row(r, p, c) < 0)
            continue;
        if (!first)
            sb_putc(b, ',');
        first = 0;
        json_str(b, r->p[p].code);
    }
    sb_putc(b, ']');
    int n = 0;
    dag_ancestors(&r->g, c, mark);
    for (int i = 0; i < r->nc; i++)
        if (mark[i])
            buf[n++] = i;
    sb_puts(b, ",\"allPrereqs\":");
    codes(b, r, buf, n);
    n = 0;
    for (int s = 0; s < r->ns; s++)
        if (registry_is_enrolled(r, s, c))
            buf[n++] = s;
    sb_puts(b, ",\"roster\":");
    write_people(b, r, buf, n, 0);
    n = registry_waitlist(r, c, buf, r->ns);
    sb_puts(b, ",\"waitlist\":");
    write_people(b, r, buf, n, 1);
    sb_putc(b, '}');
    free(lv);
    free(buf);
    free(mark);
}

static void get_graph(app *a, http_response *res)
{
    const registry *r = &a->r;
    int *lv = levels(r);
    if (!lv) {
        http_error(res, 500, "out of memory");
        return;
    }
    sbuf *b = &res->body;
    res->status = 200;
    sb_puts(b, "{\"courses\":[");
    for (int c = 0; c < r->nc; c++) {
        sb_puts(b, c ? ",{\"code\":" : "{\"code\":");
        json_str(b, r->c[c].code);
        sb_puts(b, ",\"title\":");
        json_str(b, r->c[c].title);
        sb_printf(b, ",\"level\":%d,\"enrolled\":%d,\"capacity\":%d}", lv[c], r->c[c].enrolled, r->c[c].capacity);
    }
    sb_puts(b, "],\"edges\":[");
    int first = 1;
    for (int c = 0; c < r->nc; c++)
        for (int i = 0; i < r->g.pre[c].n; i++) {
            sb_printf(b, "%s[%d,%d]", first ? "" : ",", r->g.pre[c].v[i], c);
            first = 0;
        }
    sb_printf(b, "],\"canUndo\":%s}", r->undo.len ? "true" : "false");
    free(lv);
}

/* Every program with its semester tables, as printed in the scheme. */
static void get_programs(app *a, http_response *res)
{
    const registry *r = &a->r;
    sbuf *b = &res->body;
    res->status = 200;
    sb_putc(b, '[');
    for (int p = 0; p < r->np; p++) {
        const program *g = &r->p[p];
        int students = 0;
        for (int s = 0; s < r->ns; s++)
            students += r->s[s].active && r->s[s].program == p;
        sb_puts(b, p ? ",{\"code\":" : "{\"code\":");
        json_str(b, g->code);
        sb_puts(b, ",\"name\":");
        json_str(b, g->name);
        sb_puts(b, ",\"stream\":");
        json_str(b, g->stream);
        sb_puts(b, ",\"scheme\":");
        json_str(b, g->scheme);
        sb_printf(b, ",\"students\":%d,\"credits\":%d,\"semesters\":[", students, registry_program_credits(r, p, 0));
        int first = 1;
        for (int sem = 1; sem <= MAX_SEMESTER; sem++) {
            int rows = 0;
            for (int i = 0; i < r->nrows; i++) {
                const scheme_row *w = &r->rows[i];
                if (w->program != p || w->semester != sem)
                    continue;
                if (!rows++) {
                    sb_printf(b, "%s{\"semester\":%d,\"credits\":%d,\"cycle\":", first ? "" : ",", sem,
                              registry_program_credits(r, p, sem));
                    json_str(b, sem <= 2 ? g->cycle[sem - 1] : "");
                    sb_puts(b, ",\"rows\":[");
                    first = 0;
                } else {
                    sb_putc(b, ',');
                }
                sb_printf(b, "{\"no\":%d,\"credits\":%d,\"title\":", w->no, w->credits);
                json_str(b, w->title);
                sb_puts(b, ",\"options\":");
                codes(b, r, w->option, w->noptions);
                sb_putc(b, '}');
            }
            if (rows)
                sb_puts(b, "]}");
        }
        sb_puts(b, "]}");
    }
    sb_putc(b, ']');
}

/* Credits towards the degree: courses open to everybody do not count. */
static int counts(const registry *r, int s, int c)
{
    return r->s[s].program < 0 || r->c[c].in_scheme ? r->c[c].credits : 0;
}

static int degree_credits(const registry *r, int s)
{
    int total = 0;
    if (r->s[s].program >= 0)
        return registry_program_credits(r, r->s[s].program, 0);
    for (int c = 0; c < r->nc; c++)
        total += r->c[c].credits;
    return total;
}

static const char *const filter_keys[] = { "q", "program", "year", "section", "course", "with", "status", "sort" };
#define FILTER_KEYS (sizeof filter_keys / sizeof filter_keys[0])

static int filter_error(http_response *res, const char *key)
{
    char msg[64];
    snprintf(msg, sizeof msg, "%s is not a usable filter value", key);
    http_error(res, 422, msg);
    return -1;
}

/* Students chosen by the query string. The caller frees *who. */
static int select_by_query(const registry *r, const char *query, roster_filter *f, int **who, int *n,
                           http_response *res)
{
    char v[NAME_MAX_CHARS * 4 + 4];
    roster_filter_init(f);
    for (size_t i = 0; i < FILTER_KEYS; i++)
        if (http_query_param(query, filter_keys[i], v, sizeof v) == 0 && roster_filter_set(r, f, filter_keys[i], v) != 0)
            return filter_error(res, filter_keys[i]);
    *who = malloc((size_t)(r->ns ? r->ns : 1) * sizeof **who);
    *n = *who ? roster_select(r, f, *who) : -1;
    if (*n < 0) {
        free(*who);
        http_error(res, 500, "out of memory");
        return -1;
    }
    return 0;
}

static void get_students(app *a, const http_request *req, http_response *res)
{
    const registry *r = &a->r;
    roster_filter f;
    int *who, n;
    if (select_by_query(r, req->query, &f, &who, &n, res) != 0)
        return;
    sbuf *b = &res->body;
    res->status = 200;
    sb_putc(b, '[');
    for (int i = 0; i < n; i++) {
        const student *s = &r->s[who[i]];
        char sec[2];
        sb_puts(b, i ? ",{\"id\":" : "{\"id\":");
        json_str(b, s->id);
        sb_puts(b, ",\"name\":");
        json_str(b, s->name);
        sb_puts(b, ",\"program\":");
        json_str(b, program_code(r, who[i]));
        sb_puts(b, ",\"section\":");
        json_str(b, section_text(r, who[i], sec));
        sb_printf(b, ",\"semester\":%d", registry_semester(r, who[i]));
        sb_printf(b, ",\"year\":%d,\"credits\":%d,\"enrolled\":%zu,\"waiting\":%d,\"backlog\":%d,\"passed\":%d,\"total\":%d}",
                  s->year, s->credits, s->courses.len, roster_waiting(r, who[i]), roster_backlog(r, who[i]),
                  roster_credits_passed(r, who[i]), degree_credits(r, who[i]));
    }
    sb_putc(b, ']');
    free(who);
}

/* "note" carries a non-fatal remark from the action that produced this reply,
 * such as courses the auto-planner had to leave out. */
static void get_student(app *a, int s, http_response *res, const char *note)
{
    static plan_issue issues[PLAN_ISSUES_MAX];
    const registry *r = &a->r;
    const student *st = &r->s[s];
    int *lv = levels(r), *term = malloc((size_t)r->nc * sizeof *term), *buf = malloc((size_t)r->nc * sizeof *buf);
    unsigned char *done = malloc((size_t)r->nc);
    if (!lv || !term || !buf || !done) {
        free(lv);
        free(term);
        free(buf);
        free(done);
        http_error(res, 500, "out of memory");
        return;
    }
    sbuf *b = &res->body;
    res->status = 200;
    sb_puts(b, "{\"id\":");
    json_str(b, st->id);
    sb_puts(b, ",\"name\":");
    json_str(b, st->name);
    sb_printf(b, ",\"year\":%d,\"credits\":%d,\"maxCredits\":%d,\"note\":", st->year, st->credits, MAX_CREDITS);
    json_str(b, note ? note : "");
    sb_puts(b, ",\"program\":");
    json_str(b, program_code(r, s));
    sb_puts(b, ",\"programName\":");
    json_str(b, st->program >= 0 ? r->p[st->program].name : "");
    char sec[2];
    sb_printf(b, ",\"semester\":%d,\"backlog\":%d,\"section\":", registry_semester(r, s), roster_backlog(r, s));
    json_str(b, section_text(r, s, sec));

    int n = 0, total = degree_credits(r, s), passed = 0, planned = 0, current = 0;
    for (int c = 0; c < r->nc; c++) {
        int cr = counts(r, s, c), taking = registry_is_enrolled(r, s, c);
        if (st->done[c]) {
            buf[n++] = c;
            passed += cr;
        } else if (taking) {
            current += cr;
        } else if (st->plan[c]) {
            planned += cr;
        }
    }
    sb_puts(b, ",\"completed\":");
    codes(b, r, buf, n);
    sb_printf(b, ",\"progress\":{\"total\":%d,\"passed\":%d,\"current\":%d,\"planned\":%d,\"unplanned\":%d,"
                 "\"lastTerm\":%d}", total, passed, current, planned,
              total - passed - current - planned, plan_last_term(r, s));

    sb_puts(b, ",\"enrolled\":[");
    int first = 1;
    for (const list_node *nd = st->courses.head; nd; nd = nd->next) {
        if (!first)
            sb_putc(b, ',');
        first = 0;
        write_course(b, r, (int)((intptr_t)nd->data - 1), lv);
    }
    sb_puts(b, "],\"waiting\":[");
    first = 1;
    for (int c = 0; c < r->nc; c++) {
        int pos = registry_wait_position(r, s, c);
        if (!pos)
            continue;
        sb_puts(b, first ? "{\"course\":" : ",{\"course\":");
        first = 0;
        write_course(b, r, c, lv);
        sb_printf(b, ",\"position\":%d}", pos);
    }

    sb_printf(b, "],\"plan\":{\"maxTerms\":%d,\"nextSemester\":%d,\"terms\":[", MAX_TERMS, plan_term_semester(r, s, 1));
    int last = plan_last_term(r, s);
    for (int t = 1; t <= last; t++) {
        sb_printf(b, "%s{\"term\":%d,\"credits\":%d,\"courses\":[", t > 1 ? "," : "", t, plan_term_credits(r, s, t));
        first = 1;
        for (int c = 0; c < r->nc; c++) {
            if (st->plan[c] != t)
                continue;
            if (!first)
                sb_putc(b, ',');
            first = 0;
            write_course(b, r, c, lv);
        }
        sb_puts(b, "]}");
    }

    /* "soonest" is Kahn's earliest term ignoring clashes and credit limits */
    for (int c = 0; c < r->nc; c++)
        done[c] = st->done[c] || registry_is_enrolled(r, s, c);
    dag_plan(&r->g, done, term);
    sb_puts(b, "],\"unplanned\":[");
    first = 1;
    for (int c = 0; c < r->nc; c++) {
        if (done[c] || st->plan[c] || registry_wait_position(r, s, c) ||
            !registry_in_program(r, s, c) || registry_alternative(r, s, c, 1) >= 0)
            continue;
        int soonest = term[c], row = registry_row(r, st->program, c);
        while (soonest > 0 && soonest <= MAX_TERMS && !registry_runs_in(r, c, plan_term_semester(r, s, soonest)))
            soonest++;
        int blocked[MISSING_MAX], nb;
        int min = plan_min_term(r, s, c, blocked, MISSING_MAX, &nb);
        if (!first)
            sb_putc(b, ',');
        first = 0;
        sb_puts(b, "{\"course\":");
        write_course(b, r, c, lv);
        sb_printf(b, ",\"soonest\":%d,\"minTerm\":%d,\"choice\":", soonest, min);
        json_str(b, row >= 0 && r->rows[row].noptions > 1 ? r->rows[row].title : "");
        sb_puts(b, ",\"blockedBy\":");
        codes(b, r, blocked, nb);
        sb_putc(b, '}');
    }

    sb_puts(b, "],\"issues\":[");
    int ni = plan_issues(r, s, issues, PLAN_ISSUES_MAX);
    for (int i = 0; i < ni; i++) {
        char text[200];
        plan_issue_text(r, &issues[i], text, sizeof text);
        sb_printf(b, "%s{\"term\":%d,\"course\":", i ? "," : "", issues[i].term);
        if (issues[i].course >= 0)
            json_str(b, r->c[issues[i].course].code);
        else
            sb_puts(b, "null");
        sb_puts(b, ",\"text\":");
        json_str(b, text);
        sb_putc(b, '}');
    }
    sb_puts(b, "]},\"eligible\":");
    n = 0;
    for (int c = 0; c < r->nc; c++) {
        reg_result chk;
        if (registry_check(r, s, c, &chk) == R_OK)
            buf[n++] = c;
    }
    codes(b, r, buf, n);
    sb_putc(b, '}');
    free(lv);
    free(term);
    free(buf);
    free(done);
}

static json_value *body_object(const http_request *req, http_response *res)
{
    char err[128], msg[192];
    json_value *v = json_parse(req->body, req->body_len, err, sizeof err);
    if (!v) {
        snprintf(msg, sizeof msg, "invalid JSON: %s", err);
        http_error(res, 400, msg);
        return NULL;
    }
    if (v->type != J_OBJ) {
        json_free(v);
        http_error(res, 400, "request body must be a JSON object");
        return NULL;
    }
    return v;
}

static int get_int(const json_value *o, const char *key, int lo, int hi, int *out)
{
    double v;
    if (json_get_num(o, key, &v) != 0 || v != floor(v) || v < lo || v > hi)
        return -1;
    *out = (int)v;
    return 0;
}

static void reg_error(const registry *r, http_response *res, const reg_result *rr)
{
    sbuf *b = &res->body;
    res->status = status_for(rr->code);
    b->len = 0;
    sb_puts(b, "{\"error\":");
    char msg[200];
    if (rr->code == R_CLASH && rr->clash >= 0) {
        char days[32];
        const course *o = &r->c[rr->clash];
        days_text(o->days, days, sizeof days);
        snprintf(msg, sizeof msg, "timetable clash with %s (%s %02d:00)", o->code, days, o->start);
    } else if (rr->code == R_PREREQ) {
        size_t used = (size_t)snprintf(msg, sizeof msg, "prerequisites not passed:");
        for (int i = 0; i < rr->nmissing && used < sizeof msg; i++)
            used += (size_t)snprintf(msg + used, sizeof msg - used, "%s %s", i ? "," : "", r->c[rr->missing[i]].code);
    } else if (rr->code == R_CHOICE && rr->other >= 0) {
        snprintf(msg, sizeof msg, "already has %s, which fills the same place in the program", r->c[rr->other].code);
    } else {
        snprintf(msg, sizeof msg, "%s", registry_strerror(rr->code));
    }
    json_str(b, msg);
    sb_puts(b, ",\"reason\":");
    json_str(b, reason_key(rr->code));
    sb_puts(b, ",\"missing\":");
    codes(b, r, rr->missing, rr->nmissing);
    sb_puts(b, ",\"clash\":");
    if (rr->clash >= 0)
        json_str(b, r->c[rr->clash].code);
    else
        sb_puts(b, "null");
    sb_putc(b, '}');
}

static int pick(app *a, const json_value *body, http_response *res, int *s, int *c)
{
    *s = registry_student(&a->r, json_get_str(body, "student"));
    *c = registry_course(&a->r, json_get_str(body, "course"));
    if (*s < 0 || *c < 0) {
        http_error(res, 404, *s < 0 ? "unknown student" : "unknown course");
        return -1;
    }
    return 0;
}

static void post_register(app *a, const json_value *body, http_response *res, int dry_run)
{
    int s, c;
    if (pick(a, body, res, &s, &c) != 0)
        return;
    reg_result rr;
    int rc = dry_run ? registry_check(&a->r, s, c, &rr) : registry_register(&a->r, s, c, &rr);
    if (rc != R_OK) {
        reg_error(&a->r, res, &rr);
        return;
    }
    const course *co = &a->r.c[c];
    int full = co->enrolled >= co->capacity;
    res->status = 200;
    if (dry_run)
        sb_printf(&res->body, "{\"ok\":true,\"wouldWait\":%s,\"waiting\":%zu}", full ? "true" : "false",
                  co->waitlist.len);
    else
        sb_printf(&res->body, "{\"status\":\"%s\",\"position\":%d,\"enrolled\":%d,\"capacity\":%d}",
                  rr.waitlisted ? "waitlisted" : "enrolled", rr.position, co->enrolled, co->capacity);
}

static void post_drop(app *a, const json_value *body, http_response *res)
{
    int s, c;
    if (pick(a, body, res, &s, &c) != 0)
        return;
    drop_result d;
    if (registry_drop(&a->r, s, c, &d) != R_OK) {
        http_error(res, status_for(d.code), registry_strerror(d.code));
        return;
    }
    sbuf *b = &res->body;
    res->status = 200;
    sb_printf(b, "{\"left\":\"%s\",\"promoted\":", d.was_waiting ? "waitlist" : "seat");
    if (d.promoted >= 0) {
        sb_puts(b, "{\"id\":");
        json_str(b, a->r.s[d.promoted].id);
        sb_puts(b, ",\"name\":");
        json_str(b, a->r.s[d.promoted].name);
        sb_putc(b, '}');
    } else {
        sb_puts(b, "null");
    }
    sb_puts(b, ",\"skipped\":[");
    for (int i = 0; i < d.nskipped; i++) {
        sb_puts(b, i ? ",{\"name\":" : "{\"name\":");
        json_str(b, a->r.s[d.skipped[i]].name);
        sb_puts(b, ",\"reason\":");
        json_str(b, registry_strerror(d.skip_reason[i]));
        sb_putc(b, '}');
    }
    sb_puts(b, "]}");
}

static void post_prereq(app *a, const json_value *body, http_response *res)
{
    int c = registry_course(&a->r, json_get_str(body, "course"));
    int q = registry_course(&a->r, json_get_str(body, "requires"));
    const char *action = json_get_str(body, "action");
    if (c < 0 || q < 0) {
        http_error(res, 404, "unknown course");
        return;
    }
    int add = action && strcmp(action, "add") == 0, rem = action && strcmp(action, "remove") == 0;
    if (!add && !rem) {
        http_error(res, 422, "action must be add or remove");
        return;
    }
    int rc = add ? registry_add_prereq(&a->r, c, q) : registry_remove_prereq(&a->r, c, q);
    if (rc != R_OK) {
        char msg[160];
        if (rc == R_CYCLE)
            snprintf(msg, sizeof msg, "%s already leads to %s, so requiring it would make a cycle",
                     a->r.c[c].code, a->r.c[q].code);
        else
            snprintf(msg, sizeof msg, "%s", registry_strerror(rc));
        http_error(res, status_for(rc), msg);
        return;
    }
    get_graph(a, res);
}

static void get_log(app *a, http_response *res)
{
    sbuf *b = &res->body;
    const list *l = &a->r.log;
    const log_entry **all = malloc((l->len ? l->len : 1) * sizeof *all);
    size_t n = 0;
    res->status = 200;
    sb_putc(b, '[');
    if (all) {
        for (const list_node *nd = l->head; nd; nd = nd->next)
            all[n++] = nd->data;
        for (size_t i = n; i-- > 0;) {
            sb_printf(b, "%s{\"seq\":%ld,\"kind\":", i == n - 1 ? "" : ",", all[i]->seq);
            json_str(b, all[i]->kind);
            sb_puts(b, ",\"text\":");
            json_str(b, all[i]->text);
            sb_putc(b, '}');
        }
        free(all);
    }
    sb_putc(b, ']');
}

static void get_benchmark(const http_request *req, http_response *res)
{
    char v[16];
    long max = 8000;
    if (http_query_param(req->query, "max", v, sizeof v) == 0)
        max = strtol(v, NULL, 10);
    if (max != 4000 && max != 8000 && max != 16000) {
        http_error(res, 422, "max must be 4000, 8000 or 16000");
        return;
    }
    sbuf *b = &res->body;
    sb_printf(b, "{\"queries\":%d,\"rows\":[", BENCH_PREFIX_QUERIES);
    int first = 1;
    for (int i = 0; i < bench_nsizes && bench_sizes[i] <= max; i++) {
        bench_row r;
        if (bench_run(bench_sizes[i], &r) != 0)
            continue;
        sb_printf(b, "%s{\"n\":%d,\"avlHeight\":%d,\"bstHeight\":%d,\"avlMs\":", first ? "" : ",", r.n,
                  r.avl_height, r.bst_height);
        first = 0;
        json_num(b, r.avl_ms);
        sb_puts(b, ",\"bstMs\":");
        json_num(b, r.bst_ms);
        sb_puts(b, ",\"trieMs\":");
        json_num(b, r.trie_ms);
        sb_puts(b, ",\"scanMs\":");
        json_num(b, r.scan_ms);
        sb_printf(b, ",\"hits\":%ld,\"agree\":%s}", r.trie_hits,
                  r.trie_hits == r.scan_hits && r.trie_sum == r.scan_sum ? "true" : "false");
    }
    sb_puts(b, "]}");
    res->status = 200;
}

/* Replies with the specific reason when the registry left one. */
static void refuse(const registry *r, http_response *res, int code)
{
    res->body.len = 0;
    http_error(res, status_for(code), r->detail[0] ? r->detail : registry_strerror(code));
}

static void get_summary(app *a, http_response *res)
{
    const registry *r = &a->r;
    int students = 0, taken = 0, seats = 0, waiting = 0;
    for (int s = 0; s < r->ns; s++)
        students += r->s[s].active;
    for (int c = 0; c < r->nc; c++) {
        taken += r->c[c].enrolled;
        seats += r->c[c].capacity;
        waiting += (int)r->c[c].waitlist.len;
    }
    res->status = 200;
    sb_printf(&res->body, "{\"students\":%d,\"courses\":%d,\"seatsTaken\":%d,\"seats\":%d,\"waiting\":%d,\"programs\":%d}",
              students, r->nc, taken, seats, waiting, r->np);
}

static void post_student(app *a, const json_value *body, http_response *res)
{
    registry *r = &a->r;
    const json_value *idv = json_get(body, "id"), *done = json_get(body, "completed");
    const char *name = json_get_str(body, "name");
    int year;
    if (!name || get_int(body, "year", 1, 4, &year) != 0 || (idv && idv->type != J_STR && idv->type != J_NULL) ||
        (done && done->type != J_ARR)) {
        http_error(res, 422, "give a name, a year from 1 to 4 and, optionally, an id and completed courses");
        return;
    }
    const char *prog = json_get_str(body, "program");
    int program = prog ? registry_program(r, prog) : -1;
    if (r->np ? program < 0 : prog && *prog) {
        http_error(res, 422, "program must be the code of a listed program");
        return;
    }
    int n = done ? done->len : 0;
    if (n > r->nc) {
        http_error(res, 422, "more completed courses than the catalog has");
        return;
    }
    int *passed = malloc((size_t)(n ? n : 1) * sizeof *passed);
    if (!passed) {
        http_error(res, 500, "out of memory");
        return;
    }
    for (int i = 0; i < n; i++) {
        passed[i] = done->items[i]->type == J_STR ? registry_course(r, done->items[i]->str) : -1;
        if (passed[i] < 0) {
            free(passed);
            http_error(res, 404, "unknown course in completed list");
            return;
        }
    }
    int s;
    int rc = registry_add_student(r, json_get_str(body, "id"), name, year, program, passed, n, &s);
    free(passed);
    if (rc != R_OK) {
        refuse(r, res, rc);
        return;
    }
    get_student(a, s, res, NULL);
    res->status = 201;
}

static void post_course(app *a, const json_value *body, http_response *res)
{
    registry *r = &a->r;
    const json_value *pre = json_get(body, "prereqs");
    course_spec sp = { json_get_str(body, "code"), json_get_str(body, "title"), 0, 0, 0, 0, 0, 0 };
    const char *days = json_get_str(body, "days");
    if (!sp.code || !sp.title || !days || get_int(body, "credits", 0, COURSE_CREDITS_MAX, &sp.credits) != 0 ||
        get_int(body, "capacity", 1, CAPACITY_MAX, &sp.capacity) != 0 ||
        get_int(body, "start", 7, 20, &sp.start) != 0 || get_int(body, "hours", 1, 4, &sp.len) != 0 ||
        (json_get(body, "semester") && get_int(body, "semester", 0, MAX_SEMESTER, &sp.semester) != 0) ||
        (pre && pre->type != J_ARR)) {
        http_error(res, 422, "give code, title, credits 0-12, capacity 1-300, days, start 7-20, hours 1-4 and, optionally, semester 1-8");
        return;
    }
    sp.days = registry_parse_days(days);
    /* check prerequisites before creating anything, so a refusal changes nothing */
    for (int i = 0; pre && i < pre->len; i++) {
        if (pre->items[i]->type != J_STR || registry_course(r, pre->items[i]->str) < 0) {
            http_error(res, 404, "unknown prerequisite course");
            return;
        }
    }
    int c;
    int rc = registry_add_course(r, &sp, &c);
    if (rc != R_OK) {
        refuse(r, res, rc);
        return;
    }
    for (int i = 0; pre && i < pre->len; i++)
        registry_add_prereq(r, c, registry_course(r, pre->items[i]->str));
    get_course(a, c, res);
    res->status = 201;
}

static void post_completed(app *a, int s, const json_value *body, http_response *res)
{
    int c = registry_course(&a->r, json_get_str(body, "course"));
    const json_value *v = json_get(body, "passed");
    if (c < 0) {
        http_error(res, 404, "unknown course");
        return;
    }
    if (!v || v->type != J_BOOL) {
        http_error(res, 422, "passed must be true or false");
        return;
    }
    int rc = registry_set_passed(&a->r, s, c, v->boolean);
    if (rc != R_OK)
        refuse(&a->r, res, rc);
    else
        get_student(a, s, res, NULL);
}

static void post_plan(app *a, int s, const json_value *body, http_response *res)
{
    registry *r = &a->r;
    const char *action = json_get_str(body, "action");
    int rc, term, max, used;
    if (action && strcmp(action, "auto") == 0) {
        if (get_int(body, "maxCredits", 6, MAX_CREDITS, &max) != 0) {
            http_error(res, 422, "maxCredits must be 6 to 22");
            return;
        }
        rc = plan_auto(r, s, max, &used);
        if (rc != R_OK)
            refuse(r, res, rc);
        else
            get_student(a, s, res, r->detail);
        return;
    }
    if (action && strcmp(action, "clear") == 0) {
        plan_clear(r, s);
        get_student(a, s, res, NULL);
        return;
    }
    int place = action && strcmp(action, "place") == 0;
    if (!place && !(action && strcmp(action, "remove") == 0)) {
        http_error(res, 422, "action must be place, remove, auto or clear");
        return;
    }
    int c = registry_course(r, json_get_str(body, "course"));
    if (c < 0) {
        http_error(res, 404, "unknown course");
        return;
    }
    if (place && get_int(body, "term", 1, MAX_TERMS, &term) != 0) {
        http_error(res, 422, registry_strerror(R_TERM));
        return;
    }
    rc = place ? plan_place(r, s, c, term) : plan_unplace(r, s, c);
    if (rc != R_OK)
        refuse(r, res, rc);
    else
        get_student(a, s, res, NULL);
}

/* Every class (program and year) with its sections. */
static void get_sections(app *a, http_response *res)
{
    const registry *r = &a->r;
    sbuf *b = &res->body;
    int first = 1;
    res->status = 200;
    sb_puts(b, "{\"classes\":[");
    for (int p = r->np ? 0 : -1; p < r->np; p++)
        for (int y = 1; y <= 4; y++) {
            int in[SECTIONS_MAX + 1] = { 0 }, total = 0;
            for (int s = 0; s < r->ns; s++)
                if (r->s[s].active && r->s[s].program == p && r->s[s].year == y) {
                    in[r->s[s].section]++;
                    total++;
                }
            if (!total)
                continue;
            sb_puts(b, first ? "{\"program\":" : ",{\"program\":");
            first = 0;
            json_str(b, p >= 0 ? r->p[p].code : "");
            sb_printf(b, ",\"year\":%d,\"students\":%d,\"unassigned\":%d,\"sections\":[", y, total, in[0]);
            for (int k = 1, comma = 0; k <= SECTIONS_MAX; k++)
                if (in[k]) {
                    sb_printf(b, "%s{\"name\":\"%c\",\"students\":%d}", comma ? "," : "", 'A' + k - 1, in[k]);
                    comma = 1;
                }
            sb_puts(b, "]}");
        }
    sb_printf(b, "],\"canUndo\":%s", r->sections_undo ? "true" : "false");
}

/* A program code and year in a body; empty or absent means every one. */
static int get_class(const registry *r, const json_value *body, http_response *res, int *program, int *year)
{
    const char *code = json_get_str(body, "program");
    *program = ANY;
    *year = 0;
    if (code && *code && (*program = registry_program(r, code)) < 0) {
        http_error(res, 422, "program must be the code of a listed program");
        return -1;
    }
    if (json_get(body, "year") && get_int(body, "year", 0, 4, year) != 0) {
        http_error(res, 422, "year must be 1 to 4, or 0 for every year");
        return -1;
    }
    return 0;
}

static void post_sections(app *a, const json_value *body, http_response *res)
{
    static const char *const methods[] = { "alphabetical", "random", "balanced" };
    registry *r = &a->r;
    const char *action = json_get_str(body, "action"), *how = json_get_str(body, "method");
    int program, year, rc, groups = 0, draw = 0;
    if (get_class(r, body, res, &program, &year) != 0)
        return;
    if (action && strcmp(action, "clear") == 0) {
        rc = sections_clear(r, program, year);
    } else if (action && strcmp(action, "undo") == 0) {
        r->detail[0] = '\0';
        rc = sections_undo(r);
    } else if (action && strcmp(action, "make") == 0) {
        int method = -1, count = 0, size = 0;
        for (int i = 0; how && i < 3; i++)
            if (strcmp(how, methods[i]) == 0)
                method = i;
        if (method < 0) {
            http_error(res, 422, "method must be alphabetical, random or balanced");
            return;
        }
        int by_count = get_int(body, "sections", 1, SECTIONS_MAX, &count) == 0;
        if (by_count == (get_int(body, "size", 1, 1000, &size) == 0)) {
            http_error(res, 422, "give either sections (1 to 26) or size (1 to 1000)");
            return;
        }
        if (json_get(body, "draw") && get_int(body, "draw", 1, 999999, &draw) != 0) {
            http_error(res, 422, "draw must be 1 to 999999");
            return;
        }
        if (!draw) {
            struct timespec t;
            clock_gettime(CLOCK_REALTIME, &t);
            draw = (int)(((unsigned long)t.tv_nsec / 1000 + (unsigned long)t.tv_sec * 7919) % 999999) + 1;
        }
        rc = sections_make(r, program, year, method, count, size, (uint32_t)draw, &groups);
        if (method != SPLIT_RANDOM)
            draw = 0;
    } else {
        http_error(res, 422, "action must be make, clear or undo");
        return;
    }
    if (rc != R_OK) {
        refuse(r, res, rc);
        return;
    }
    get_sections(a, res);
    sb_printf(&res->body, ",\"divided\":%d,\"draw\":%d}", groups, draw);
}

static void post_student_section(app *a, int s, const json_value *body, http_response *res)
{
    const char *v = json_get_str(body, "section");
    int section = !v ? -1 : !*v ? 0 : *v >= 'A' && *v <= 'Z' && !v[1] ? *v - 'A' + 1 : -1;
    int rc = sections_move(&a->r, s, section);
    if (rc != R_OK)
        refuse(&a->r, res, rc);
    else
        get_student(a, s, res, NULL);
}

/* Registers everybody a filter selects for one course. */
static void post_register_all(app *a, const json_value *body, http_response *res)
{
    registry *r = &a->r;
    const json_value *fv = json_get(body, "filter"), *dry = json_get(body, "dryRun");
    int c = registry_course(r, json_get_str(body, "course"));
    if (c < 0) {
        http_error(res, 404, "unknown course");
        return;
    }
    /* required, so that a misspelt request cannot register the whole college */
    if (!fv || fv->type != J_OBJ || (dry && dry->type != J_BOOL)) {
        http_error(res, 422, "give a filter object ({} selects every student) and, optionally, dryRun");
        return;
    }
    roster_filter f;
    roster_filter_init(&f);
    for (int i = 0; i < fv->len; i++) {
        int known = 0;
        for (size_t k = 0; k < FILTER_KEYS; k++)
            known |= strcmp(fv->keys[i], filter_keys[k]) == 0;
        if (!known) {
            http_error(res, 422, "unknown filter");
            return;
        }
        if (fv->items[i]->type != J_STR || roster_filter_set(r, &f, fv->keys[i], fv->items[i]->str) != 0) {
            filter_error(res, fv->keys[i]);
            return;
        }
    }
    int *who = malloc((size_t)(r->ns ? r->ns : 1) * sizeof *who);
    int n = who ? roster_select(r, &f, who) : -1;
    if (n < 0) {
        free(who);
        http_error(res, 500, "out of memory");
        return;
    }
    bulk_result out;
    roster_register(r, who, n, c, dry && dry->boolean, &out);
    free(who);
    sbuf *b = &res->body;
    res->status = 200;
    sb_printf(b, "{\"matched\":%d,\"enrolled\":%d,\"waitlisted\":%d,\"refused\":%d,\"reasons\":[", n, out.enrolled,
              out.waitlisted, out.refused);
    for (int i = 0, first = 1; i <= R_NOMEM; i++) {
        if (!out.reasons[i])
            continue;
        sb_puts(b, first ? "{\"reason\":" : ",{\"reason\":");
        first = 0;
        json_str(b, reason_key(i));
        sb_puts(b, ",\"message\":");
        json_str(b, registry_strerror(i));
        sb_printf(b, ",\"students\":%d}", out.reasons[i]);
    }
    sb_puts(b, "]}");
}

static void post_import(app *a, const json_value *body, http_response *res)
{
    static import_result out;
    const char *csv = json_get_str(body, "csv");
    const json_value *dry = json_get(body, "dryRun");
    if (!csv || (dry && dry->type != J_BOOL)) {
        http_error(res, 422, "give the text of a CSV file as csv and, optionally, dryRun");
        return;
    }
    int rc = import_students(&a->r, csv, dry && dry->boolean, &out);
    if (rc != R_OK) {
        refuse(&a->r, res, rc);
        return;
    }
    sbuf *b = &res->body;
    res->status = 200;
    sb_printf(b, "{\"rows\":%d,\"added\":%d,\"failed\":%d,\"errors\":[", out.rows, out.added, out.failed);
    for (int i = 0; i < out.failed && i < IMPORT_ERRORS_MAX; i++) {
        sb_printf(b, "%s{\"line\":%d,\"name\":", i ? "," : "", out.errors[i].line);
        json_str(b, out.errors[i].name);
        sb_puts(b, ",\"message\":");
        json_str(b, out.errors[i].why);
        sb_putc(b, '}');
    }
    sb_puts(b, "]}");
}

/* How many students somebody should look at, by the filters that list them. */
static void get_attention(app *a, http_response *res)
{
    const registry *r = &a->r;
    int waiting = 0, idle = 0, backlog = 0, unsectioned = 0;
    for (int s = 0; s < r->ns; s++) {
        if (!r->s[s].active)
            continue;
        int w = roster_waiting(r, s);
        waiting += w > 0;
        idle += !w && !r->s[s].courses.len;
        backlog += roster_backlog(r, s) > 0;
        unsectioned += !r->s[s].section;
    }
    res->status = 200;
    sb_printf(&res->body, "{\"waiting\":%d,\"idle\":%d,\"backlog\":%d,\"unsectioned\":%d}", waiting, idle, backlog,
              unsectioned);
}

/* /api/export/<file>: a dated download. The files about students take the
 * filters of /api/students and say in their name what was chosen. */
static void get_export(app *a, const http_request *req, const char *file, http_response *res)
{
    static const struct {
        const char *file, *name, *ext, *type;
        void (*write)(sbuf *, const registry *);
        void (*write_who)(sbuf *, const registry *, const int *, int);
    } kinds[] = {
        { "students.csv", "students", "csv", "text/csv; charset=utf-8", NULL, export_students_csv },
        { "sections.csv", "sections", "csv", "text/csv; charset=utf-8", NULL, export_sections_csv },
        { "registrations.csv", "registrations", "csv", "text/csv; charset=utf-8", NULL, export_registrations_csv },
        { "courses.csv", "courses", "csv", "text/csv; charset=utf-8", export_courses_csv, NULL },
        { "courseflow.json", "all", "json", "application/json", export_json, NULL },
    };
    const registry *r = &a->r;
    for (size_t i = 0; i < sizeof kinds / sizeof kinds[0]; i++) {
        if (strcmp(file, kinds[i].file) != 0)
            continue;
        char day[16] = "today", scope[48] = "";
        time_t now = time(NULL);
        struct tm *tm = localtime(&now);
        if (tm)
            strftime(day, sizeof day, "%Y-%m-%d", tm);
        if (kinds[i].write_who) {
            roster_filter f;
            int *who, n;
            if (select_by_query(r, req->query, &f, &who, &n, res) != 0)
                return;
            kinds[i].write_who(&res->body, r, who, n);
            free(who);
            char year[8] = "", section[12] = "";
            if (f.year)
                snprintf(year, sizeof year, "-year%d", f.year);
            if (f.section > 0)
                snprintf(section, sizeof section, "-%c", 'A' + f.section - 1);
            snprintf(scope, sizeof scope, "%s%s%s%s%s%s", f.program >= 0 ? "-" : "",
                     f.program >= 0 ? r->p[f.program].code : "", year, section, f.course >= 0 ? "-" : "",
                     f.course >= 0 ? r->c[f.course].code : "");
        } else {
            kinds[i].write(&res->body, r);
        }
        res->status = 200;
        res->content_type = kinds[i].type;
        snprintf(res->filename, sizeof res->filename, "courseflow-%s%s-%s.%s", kinds[i].name, scope, day, kinds[i].ext);
        return;
    }
    http_error(res, 404, "no such export");
}

/* /api/students/<id> (GET), /api/students/<id>/{remove,completed,plan,section} (POST) */
static void student_route(app *a, const http_request *req, const char *rest, http_response *res)
{
    char id[24];
    const char *slash = strchr(rest, '/');
    size_t n = slash ? (size_t)(slash - rest) : strlen(rest);
    const char *action = slash ? slash + 1 : "";
    int post = strcmp(req->method, "POST") == 0;
    if (n == 0 || n >= sizeof id || (*action && strcmp(action, "remove") != 0 &&
                                     strcmp(action, "completed") != 0 && strcmp(action, "plan") != 0 &&
                                     strcmp(action, "section") != 0)) {
        http_error(res, 404, "not found");
        return;
    }
    if (*action ? !post : post) {
        http_error(res, 405, "method not allowed");
        return;
    }
    memcpy(id, rest, n);
    id[n] = '\0';
    int s = registry_student(&a->r, id);
    if (s < 0) {
        http_error(res, 404, "unknown student");
        return;
    }
    if (!*action) {
        get_student(a, s, res, NULL);
        return;
    }
    if (strcmp(action, "remove") == 0) {
        int promoted;
        registry_remove_student(&a->r, s, &promoted);
        res->status = 200;
        sb_printf(&res->body, "{\"promoted\":%d}", promoted);
        return;
    }
    json_value *body = body_object(req, res);
    if (!body)
        return;
    if (strcmp(action, "completed") == 0)
        post_completed(a, s, body, res);
    else if (strcmp(action, "section") == 0)
        post_student_section(a, s, body, res);
    else
        post_plan(a, s, body, res);
    json_free(body);
}

/* /api/courses/<code> (GET) and /api/courses/<code>/capacity (POST) */
static void course_route(app *a, const http_request *req, const char *rest, http_response *res)
{
    char code[16];
    const char *slash = strchr(rest, '/');
    size_t n = slash ? (size_t)(slash - rest) : strlen(rest);
    const char *action = slash ? slash + 1 : "";
    int post = strcmp(req->method, "POST") == 0;
    if (n == 0 || n >= sizeof code || (*action && strcmp(action, "capacity") != 0)) {
        http_error(res, 404, "not found");
        return;
    }
    if (*action ? !post : post) {
        http_error(res, 405, "method not allowed");
        return;
    }
    memcpy(code, rest, n);
    code[n] = '\0';
    int c = registry_course(&a->r, code);
    if (c < 0) {
        http_error(res, 404, "unknown course");
        return;
    }
    if (!*action) {
        get_course(a, c, res);
        return;
    }
    json_value *body = body_object(req, res);
    if (!body)
        return;
    int cap, promoted;
    if (get_int(body, "capacity", 1, CAPACITY_MAX, &cap) != 0) {
        http_error(res, 422, registry_strerror(R_CAPACITY));
    } else {
        int rc = registry_set_capacity(&a->r, c, cap, &promoted);
        if (rc != R_OK) {
            http_error(res, status_for(rc), registry_strerror(rc));
        } else {
            res->status = 200;
            sb_printf(&res->body, "{\"capacity\":%d,\"promoted\":%d}", cap, promoted);
        }
    }
    json_free(body);
}

static void handle_api(void *ctx, const http_request *req, http_response *res)
{
    app *a = ctx;
    const char *p = req->path;
    int get = strcmp(req->method, "GET") == 0, post = strcmp(req->method, "POST") == 0;
    res->content_type = "application/json";
    if (!get && !post) {
        http_error(res, 405, "method not allowed");
        return;
    }
    if (strncmp(p, "/api/export/", 12) == 0) {
        if (get)
            get_export(a, req, p + 12, res);
        else
            http_error(res, 405, "method not allowed");
        return;
    }
    if (strncmp(p, "/api/courses/", 13) == 0) {
        course_route(a, req, p + 13, res);
        return;
    }
    if (strncmp(p, "/api/students/", 14) == 0) {
        student_route(a, req, p + 14, res);
        return;
    }
    /* these paths list on GET and change on POST */
    if (post && (strcmp(p, "/api/students") == 0 || strcmp(p, "/api/courses") == 0 || strcmp(p, "/api/sections") == 0)) {
        json_value *body = body_object(req, res);
        if (!body)
            return;
        if (strcmp(p, "/api/students") == 0)
            post_student(a, body, res);
        else if (strcmp(p, "/api/sections") == 0)
            post_sections(a, body, res);
        else
            post_course(a, body, res);
        json_free(body);
        return;
    }
    static const char *const gets[] = { "/api/health", "/api/courses", "/api/students", "/api/graph",
                                        "/api/log", "/api/benchmark", "/api/summary", "/api/programs",
                                        "/api/sections", "/api/attention" };
    static const char *const posts[] = { "/api/register", "/api/check", "/api/drop", "/api/prereqs",
                                         "/api/undo", "/api/reset", "/api/register-all", "/api/import" };
    int is_get = 0, is_post = 0;
    for (size_t i = 0; i < sizeof gets / sizeof gets[0]; i++)
        is_get |= strcmp(p, gets[i]) == 0;
    for (size_t i = 0; i < sizeof posts / sizeof posts[0]; i++)
        is_post |= strcmp(p, posts[i]) == 0;
    if (!is_get && !is_post) {
        http_error(res, 404, "not found");
        return;
    }
    if ((is_get && !get) || (is_post && !post)) {
        http_error(res, 405, "method not allowed");
        return;
    }
    res->status = 200;
    if (strcmp(p, "/api/health") == 0) {
        sb_puts(&res->body, "{\"ok\":true}");
    } else if (strcmp(p, "/api/summary") == 0) {
        get_summary(a, res);
    } else if (strcmp(p, "/api/sections") == 0) {
        get_sections(a, res);
        sb_putc(&res->body, '}');
    } else if (strcmp(p, "/api/attention") == 0) {
        get_attention(a, res);
    } else if (strcmp(p, "/api/programs") == 0) {
        get_programs(a, res);
    } else if (strcmp(p, "/api/courses") == 0) {
        get_courses(a, req, res);
    } else if (strcmp(p, "/api/students") == 0) {
        get_students(a, req, res);
    } else if (strcmp(p, "/api/graph") == 0) {
        get_graph(a, res);
    } else if (strcmp(p, "/api/log") == 0) {
        get_log(a, res);
    } else if (strcmp(p, "/api/benchmark") == 0) {
        get_benchmark(req, res);
    } else if (strcmp(p, "/api/undo") == 0) {
        curriculum_edit e;
        int rc = registry_undo(&a->r, &e);
        if (rc != R_OK)
            http_error(res, status_for(rc), registry_strerror(rc));
        else
            get_graph(a, res);
    } else if (strcmp(p, "/api/reset") == 0) {
        char err[256] = "", msg[320];
        if (registry_reload(&a->r, a->path, err, sizeof err) != 0) {
            snprintf(msg, sizeof msg, "nothing was reset, the catalog could not be read: %s", err);
            http_error(res, 500, msg);
        } else {
            sb_puts(&res->body, "{\"ok\":true}");
        }
    } else {
        json_value *body = body_object(req, res);
        if (!body)
            return;
        if (strcmp(p, "/api/register") == 0)
            post_register(a, body, res, 0);
        else if (strcmp(p, "/api/check") == 0)
            post_register(a, body, res, 1);
        else if (strcmp(p, "/api/drop") == 0)
            post_drop(a, body, res);
        else if (strcmp(p, "/api/register-all") == 0)
            post_register_all(a, body, res);
        else if (strcmp(p, "/api/import") == 0)
            post_import(a, body, res);
        else
            post_prereq(a, body, res);
        json_free(body);
    }
}

static void usage(void)
{
    fprintf(stderr, "usage: courseflow [--port N] [--host ADDR] [--public-host NAME] [--data FILE] [--web DIR]\n"
                    "       courseflow --bench [MAX_N]\n");
}

int main(int argc, char **argv)
{
    app a;
    memset(&a, 0, sizeof a);
    int port = 8110;
    const char *host = "127.0.0.1", *web = "web";
    a.path = "data/catalog.txt";
    for (int i = 1; i < argc; i++) {
        int more = i + 1 < argc;
        if (strcmp(argv[i], "--bench") == 0) {
            bench_print(stdout, more ? atoi(argv[i + 1]) : 16000);
            return 0;
        } else if (strcmp(argv[i], "--port") == 0 && more) {
            port = atoi(argv[++i]);
        } else if (strcmp(argv[i], "--host") == 0 && more) {
            host = argv[++i];
        } else if (strcmp(argv[i], "--public-host") == 0 && more) {
            http_set_public_host(argv[++i]);
        } else if (strcmp(argv[i], "--data") == 0 && more) {
            a.path = argv[++i];
        } else if (strcmp(argv[i], "--web") == 0 && more) {
            web = argv[++i];
        } else {
            usage();
            return 2;
        }
    }
    if (port <= 0 || port > 65535) {
        usage();
        return 2;
    }
    char err[256] = "";
    if (registry_reload(&a.r, a.path, err, sizeof err) != 0) {
        fprintf(stderr, "%s\n", err);
        return 1;
    }
    struct sigaction sa;
    memset(&sa, 0, sizeof sa);
    sa.sa_handler = on_signal;
    sigemptyset(&sa.sa_mask);
    sigaction(SIGINT, &sa, NULL);
    sigaction(SIGTERM, &sa, NULL);
    signal(SIGPIPE, SIG_IGN);
    printf("Loaded %s: %d programs, %d courses, %d students\n", a.path, a.r.np, a.r.nc, a.r.ns);
    int rc = http_serve(host, port, web, handle_api, &a, &stop_flag);
    registry_free(&a.r);
    printf("Stopped.\n");
    return rc == 0 ? 0 : 1;
}
