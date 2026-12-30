#include "plan.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static int valid_student(const registry *r, int s)
{
    return s >= 0 && s < r->ns && r->s[s].active;
}

/* A prerequisite counts for a course in term t when it is passed, being
 * taken this term, or planned for an earlier term. */
static int satisfied(const registry *r, int s, int p, int t)
{
    const student *st = &r->s[s];
    return st->done[p] || registry_is_enrolled(r, s, p) || (st->plan[p] && st->plan[p] < t);
}

int plan_term_credits(const registry *r, int s, int term)
{
    int total = 0;
    for (int c = 0; c < r->nc; c++)
        if (r->s[s].plan[c] == term)
            total += r->c[c].credits;
    return total;
}

int plan_last_term(const registry *r, int s)
{
    int last = 0;
    for (int c = 0; c < r->nc; c++)
        if (r->s[s].plan[c] > last)
            last = r->s[s].plan[c];
    return last;
}

int plan_term_semester(const registry *r, int s, int term)
{
    return registry_semester(r, s) + term;
}

static void push_issue(plan_issue *out, int max, int *n, plan_issue is)
{
    if (*n < max)
        out[*n] = is;
    (*n)++;
}

/* O(V + E) for prerequisites plus O(k^2) clash pairs inside each term. */
int plan_issues(const registry *r, int s, plan_issue *out, int max)
{
    const student *st = &r->s[s];
    int n = 0;
    for (int c = 0; c < r->nc; c++) {
        int t = st->plan[c];
        if (!t)
            continue;
        if (st->done[c] || registry_is_enrolled(r, s, c))
            push_issue(out, max, &n, (plan_issue){ PLAN_TAKEN, c, -1, t, 0 });
        for (int i = 0; i < r->g.pre[c].n; i++) {
            int p = r->g.pre[c].v[i];
            if (!satisfied(r, s, p, t))
                push_issue(out, max, &n, (plan_issue){ PLAN_PREREQ, c, p, t, 0 });
        }
        if (!registry_runs_in(r, c, plan_term_semester(r, s, t)))
            push_issue(out, max, &n, (plan_issue){ PLAN_SEMESTER, c, -1, t, 0 });
        int other = registry_alternative(r, s, c, 1);
        if (other >= 0 && !(st->plan[other] && other < c))   /* report a planned pair once */
            push_issue(out, max, &n, (plan_issue){ PLAN_CHOICE, c, other, t, 0 });
        for (int d = c + 1; d < r->nc; d++)
            if (st->plan[d] == t && slots_clash(&r->c[c], &r->c[d]))
                push_issue(out, max, &n, (plan_issue){ PLAN_CLASH, c, d, t, 0 });
    }
    for (int t = 1; t <= MAX_TERMS; t++) {
        int cr = plan_term_credits(r, s, t);
        if (cr > MAX_CREDITS)
            push_issue(out, max, &n, (plan_issue){ PLAN_CREDITS, -1, -1, t, cr });
    }
    return n < max ? n : max;
}

void plan_issue_text(const registry *r, const plan_issue *is, char *buf, size_t n)
{
    const char *code = is->course >= 0 ? r->c[is->course].code : "";
    switch (is->kind) {
    case PLAN_PREREQ:
        snprintf(buf, n, "%s in term %d needs %s first, but %s is not passed or planned earlier",
                 code, is->term, r->c[is->other].code, r->c[is->other].code);
        break;
    case PLAN_CLASH:
        snprintf(buf, n, "%s and %s overlap in term %d", code, r->c[is->other].code, is->term);
        break;
    case PLAN_SEMESTER:
        snprintf(buf, n, "%s belongs to semester %d and does not run in term %d", code,
                 r->c[is->course].semester, is->term);
        break;
    case PLAN_CHOICE:
        snprintf(buf, n, "%s fills the same place in the program as %s; only one of them counts", code,
                 r->c[is->other].code);
        break;
    case PLAN_CREDITS:
        snprintf(buf, n, "term %d has %d credits, above the %d credit limit", is->term, is->credits, MAX_CREDITS);
        break;
    default:
        snprintf(buf, n, "%s is already passed or being taken but is still planned for term %d", code, is->term);
    }
}

/* An issue is new when nothing like it existed before; for credit
 * overloads, only a higher total than before counts as new. */
static int find_new(const plan_issue *before, int nb, const plan_issue *after, int na)
{
    for (int i = 0; i < na; i++) {
        const plan_issue *x = &after[i];
        int seen = 0;
        for (int j = 0; j < nb && !seen; j++) {
            const plan_issue *y = &before[j];
            if (x->kind != y->kind || x->term != y->term)
                continue;
            seen = x->kind == PLAN_CREDITS ? y->credits >= x->credits
                                           : x->course == y->course && x->other == y->other;
        }
        if (!seen)
            return i;
    }
    return -1;
}

/* Applies plan[c] = term, keeps it if no new issue appears, else reverts
 * and explains. */
static int try_set(registry *r, int s, int c, int term)
{
    static plan_issue before[PLAN_ISSUES_MAX], after[PLAN_ISSUES_MAX];   /* too big for the stack */
    unsigned char old = r->s[s].plan[c];
    int nb = plan_issues(r, s, before, PLAN_ISSUES_MAX);
    r->s[s].plan[c] = (unsigned char)term;
    int na = plan_issues(r, s, after, PLAN_ISSUES_MAX);
    int bad = find_new(before, nb, after, na);
    if (bad >= 0) {
        plan_issue_text(r, &after[bad], r->detail, sizeof r->detail);
        r->s[s].plan[c] = old;
        return R_PLAN;
    }
    return R_OK;
}

int plan_min_term(const registry *r, int s, int c, int *blocked, int max, int *nblocked)
{
    const student *st = &r->s[s];
    int need = 1;
    *nblocked = 0;
    for (int i = 0; i < r->g.pre[c].n; i++) {
        int p = r->g.pre[c].v[i];
        if (st->done[p] || registry_is_enrolled(r, s, p))
            continue;
        if (st->plan[p]) {
            if (st->plan[p] + 1 > need)
                need = st->plan[p] + 1;
        } else if (*nblocked < max) {
            blocked[(*nblocked)++] = p;
        }
    }
    if (*nblocked)
        return 0;
    while (need <= MAX_TERMS && !registry_runs_in(r, c, plan_term_semester(r, s, need)))
        need++;
    return need;
}

static int open_for_planning(registry *r, int s, int c)
{
    const student *st = &r->s[s];
    if (st->done[c])
        return R_COMPLETED;
    if (registry_is_enrolled(r, s, c))
        return R_ENROLLED;
    if (registry_wait_position(r, s, c)) {
        snprintf(r->detail, sizeof r->detail, "%s is on this term's waitlist; leave it before planning",
                 r->c[c].code);
        return R_WAITING;
    }
    return registry_in_program(r, s, c) ? R_OK : R_PROGRAM;
}

int plan_place(registry *r, int s, int c, int term)
{
    r->detail[0] = '\0';
    if (!valid_student(r, s))
        return R_NO_STUDENT;
    if (c < 0 || c >= r->nc)
        return R_NO_COURSE;
    if (term < 1 || term > MAX_TERMS)
        return R_TERM;
    int rc = open_for_planning(r, s, c);
    if (rc != R_OK)
        return rc;
    int old = r->s[s].plan[c];
    if (old == term) {
        snprintf(r->detail, sizeof r->detail, "%s is already in term %d", r->c[c].code, term);
        return R_EXISTS;
    }
    if ((rc = try_set(r, s, c, term)) != R_OK)
        return rc;
    if (old)
        registry_log(r, "plan", "%s: %s moved from term %d to term %d", r->s[s].name, r->c[c].code, old, term);
    else
        registry_log(r, "plan", "%s: %s planned for term %d", r->s[s].name, r->c[c].code, term);
    return R_OK;
}

int plan_unplace(registry *r, int s, int c)
{
    r->detail[0] = '\0';
    if (!valid_student(r, s))
        return R_NO_STUDENT;
    if (c < 0 || c >= r->nc)
        return R_NO_COURSE;
    int old = r->s[s].plan[c];
    if (!old)
        return R_NOT_PLANNED;
    int rc = try_set(r, s, c, 0);
    if (rc != R_OK)
        return rc;
    registry_log(r, "plan", "%s: %s taken out of term %d", r->s[s].name, r->c[c].code, old);
    return R_OK;
}

int plan_clear(registry *r, int s)
{
    if (!valid_student(r, s))
        return R_NO_STUDENT;
    memset(r->s[s].plan, 0, (size_t)r->nc);
    registry_log(r, "plan", "%s: plan cleared", r->s[s].name);
    return R_OK;
}

/* height[c]: courses on the longest chain starting at c, computed in
 * reverse topological order so every dependent is done first. */
static int *chain_heights(const registry *r)
{
    int *level = malloc((size_t)(r->nc ? r->nc : 1) * sizeof *level);
    int *height = calloc((size_t)(r->nc ? r->nc : 1), sizeof *height);
    if (!level || !height) {
        free(level);
        free(height);
        return NULL;
    }
    dag_levels(&r->g, level);
    int top = 0;
    for (int c = 0; c < r->nc; c++)
        if (level[c] > top)
            top = level[c];
    for (int l = top; l >= 1; l--)
        for (int c = 0; c < r->nc; c++) {
            if (level[c] != l)
                continue;
            height[c] = 1;
            for (int i = 0; i < r->g.post[c].n; i++) {
                int d = r->g.post[c].v[i];
                if (height[d] + 1 > height[c])
                    height[c] = height[d] + 1;
            }
        }
    free(level);
    return height;
}

typedef struct {
    heap_node hn;   /* first, so a heap_node pointer is a candidate pointer */
    int course;
} candidate;

static int clashes_in_term(const registry *r, int s, int c, int t)
{
    for (int d = 0; d < r->nc; d++)
        if (d != c && r->s[s].plan[d] == t && slots_clash(&r->c[c], &r->c[d]))
            return 1;
    return 0;
}

/* Marks what the plan still has to place. Without programs that is every
 * course left; with one, each unfilled row of its scheme, choosing an option
 * where there are several. Returns how many courses are wanted. */
static int choose_todo(const registry *r, int s, unsigned char *todo)
{
    const student *st = &r->s[s];
    int wanted = 0;
    if (st->program < 0) {
        for (int c = 0; c < r->nc; c++) {
            todo[c] = !st->done[c] && !registry_is_enrolled(r, s, c) && !registry_wait_position(r, s, c);
            wanted += todo[c];
        }
        return wanted;
    }
    for (int i = 0; i < r->nrows; i++) {
        const scheme_row *w = &r->rows[i];
        if (w->program != st->program)
            continue;
        int pick = -1, filled = 0;
        for (int pass = 0; pass < 2 && pick < 0 && !filled; pass++)
            for (int k = 0; k < w->noptions && pick < 0 && !filled; k++) {
                int c = w->option[k], again = 0;
                filled = st->done[c] || registry_is_enrolled(r, s, c) || registry_wait_position(r, s, c);
                if (filled || registry_alternative(r, s, c, 0) >= 0)
                    continue;
                if (pass == 0 && strncmp(r->c[c].code, r->p[st->program].code, 2) == 0)
                    continue;
                for (int d = 0; d < r->nc && !again; d++)
                    again = todo[d] && strcmp(r->c[d].title, r->c[c].title) == 0;
                if (!again)
                    pick = c;
            }
        if (pick >= 0 && !filled) {
            todo[pick] = 1;
            wanted++;
        }
    }
    return wanted;
}

/* List scheduling: each term, every course whose prerequisites are met
 * goes into a min-heap keyed so the most urgent comes out first; take it if
 * it fits the credit limit and does not clash, otherwise leave it for a
 * later term. A greedy heuristic, not a guaranteed minimum number of terms. */
int plan_auto(registry *r, int s, int max_credits, int *terms)
{
    r->detail[0] = '\0';
    *terms = 0;
    if (!valid_student(r, s))
        return R_NO_STUDENT;
    if (max_credits < 6 || max_credits > MAX_CREDITS) {
        snprintf(r->detail, sizeof r->detail, "credits per term must be 6 to %d", MAX_CREDITS);
        return R_INVALID;
    }
    student *st = &r->s[s];
    size_t n = (size_t)(r->nc ? r->nc : 1);
    unsigned char *saved = malloc(n);
    unsigned char *todo = calloc(n, 1);
    candidate *cand = malloc(n * sizeof *cand);
    int *height = chain_heights(r);
    if (!saved || !todo || !cand || !height) {
        free(saved);
        free(todo);
        free(cand);
        free(height);
        return R_NOMEM;
    }
    memcpy(saved, st->plan, n);
    memset(st->plan, 0, n);
    int wanted = choose_todo(r, s, todo), left = 0;
    /* a course that depends on one still on a waitlist cannot be placed yet */
    for (int changed = 1; changed;) {
        changed = 0;
        for (int c = 0; c < r->nc; c++)
            for (int i = 0; todo[c] && i < r->g.pre[c].n; i++) {
                int p = r->g.pre[c].v[i];
                if (!st->done[p] && !registry_is_enrolled(r, s, p) && !todo[p]) {
                    todo[c] = 0;
                    changed = 1;
                }
            }
    }
    for (int c = 0; c < r->nc; c++)
        left += todo[c];
    int held = wanted - left;
    int rc = R_OK;
    for (int t = 1; left > 0 && rc == R_OK; t++) {
        if (t > MAX_TERMS) {
            snprintf(r->detail, sizeof r->detail,
                     "%d courses do not fit in %d terms at %d credits per term; raise the limit",
                     left, MAX_TERMS, max_credits);
            rc = R_PLAN;
            break;
        }
        ix_heap h;
        ixheap_init(&h);
        int off_semester = 0;
        for (int c = 0; c < r->nc; c++) {
            if (!todo[c] || st->plan[c])
                continue;
            int ready = 1;
            for (int i = 0; i < r->g.pre[c].n && ready; i++)
                ready = satisfied(r, s, r->g.pre[c].v[i], t);
            if (!ready)
                continue;
            if (!registry_runs_in(r, c, plan_term_semester(r, s, t))) {
                off_semester++;
                continue;
            }
            cand[c].course = c;
            cand[c].hn.key = -((long)height[c] * 100 + r->c[c].credits) * 1000 + c;
            if (ixheap_push(&h, &cand[c].hn) != 0) {
                rc = R_NOMEM;
                break;
            }
        }
        int used = 0, placed = 0, offered = (int)h.len;
        heap_node *top;
        while (rc == R_OK && (top = ixheap_pop(&h))) {
            int c = ((candidate *)top)->course;
            if (used + r->c[c].credits > max_credits || clashes_in_term(r, s, c, t))
                continue;
            st->plan[c] = (unsigned char)t;
            used += r->c[c].credits;
            placed++;
            left--;
        }
        ixheap_free(&h);
        if (rc == R_OK && !placed && off_semester)
            continue;   /* what is ready runs in the other half of the year */
        if (rc == R_OK && !placed) {
            if (offered)
                snprintf(r->detail, sizeof r->detail, "no remaining course fits within %d credits per term", max_credits);
            else
                snprintf(r->detail, sizeof r->detail, "remaining courses cannot be ordered");
            rc = R_PLAN;
        }
        if (rc == R_OK)
            *terms = t;
    }
    if (rc != R_OK) {
        memcpy(st->plan, saved, n);
        *terms = 0;
    } else {
        registry_log(r, "plan", "%s: plan rebuilt, %d terms at up to %d credits", st->name, *terms, max_credits);
        if (held)
            snprintf(r->detail, sizeof r->detail,
                     "%d course%s left unplanned: they depend on a course this student is waitlisted for or has not passed",
                     held, held == 1 ? "" : "s");
    }
    free(saved);
    free(todo);
    free(cand);
    free(height);
    return rc;
}
