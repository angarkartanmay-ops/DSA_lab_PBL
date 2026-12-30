#include "roster.h"

#include <ctype.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>

#include "sort.h"

void roster_filter_init(roster_filter *f)
{
    memset(f, 0, sizeof *f);
    f->program = f->section = ANY;
    f->course = -1;
}

/* Position of value in a list of words, or -1. */
static int word(const char *value, const char *const *words, int n)
{
    for (int i = 0; i < n; i++)
        if (strcmp(value, words[i]) == 0)
            return i;
    return -1;
}

int roster_filter_set(const registry *r, roster_filter *f, const char *key, const char *value)
{
    static const char *const with[] = { "any", "enrolled", "waiting", "passed", "eligible" };
    static const char *const status[] = { "any", "waiting", "idle", "backlog" };
    static const char *const sort[] = { "added", "name", "id", "credits", "passed" };
    if (!*value)
        return 0;
    if (strcmp(key, "q") == 0) {
        if (strlen(value) >= sizeof f->q)
            return -1;
        snprintf(f->q, sizeof f->q, "%s", value);
        return 0;
    }
    if (strcmp(key, "program") == 0)
        return (f->program = registry_program(r, value)) < 0 ? -1 : 0;
    if (strcmp(key, "course") == 0)
        return (f->course = registry_course(r, value)) < 0 ? -1 : 0;
    if (strcmp(key, "year") == 0) {
        if (value[0] < '1' || value[0] > '4' || value[1])
            return -1;
        f->year = value[0] - '0';
        return 0;
    }
    if (strcmp(key, "section") == 0) {
        if (strcmp(value, "none") == 0)
            f->section = 0;
        else if (value[0] >= 'A' && value[0] <= 'Z' && !value[1])
            f->section = value[0] - 'A' + 1;
        else
            return -1;
        return 0;
    }
    if (strcmp(key, "with") == 0)
        return (f->with = word(value, with, 5)) < 0 ? -1 : 0;
    if (strcmp(key, "status") == 0)
        return (f->status = word(value, status, 4)) < 0 ? -1 : 0;
    if (strcmp(key, "sort") == 0)
        return (f->sort = word(value, sort, 5)) < 0 ? -1 : 0;
    return -1;
}

static int contains_ci(const char *hay, const char *needle)
{
    size_t n = strlen(needle);
    for (; *hay; hay++)
        if (strncasecmp(hay, needle, n) == 0)
            return 1;
    return n == 0;
}

int roster_waiting(const registry *r, int s)
{
    int n = 0;
    for (int c = 0; c < r->nc; c++)
        n += r->c[c].waitlist.len && registry_wait_position(r, s, c) > 0;
    return n;
}

int roster_credits_passed(const registry *r, int s)
{
    int n = 0;
    for (int c = 0; c < r->nc; c++)
        if (r->s[s].done[c] && (r->s[s].program < 0 || r->c[c].in_scheme))
            n += r->c[c].credits;
    return n;
}

int roster_backlog(const registry *r, int s)
{
    int n = 0, now = registry_semester(r, s);
    for (int i = 0; i < r->nrows; i++) {
        const scheme_row *w = &r->rows[i];
        if (w->program != r->s[s].program || w->semester >= now)
            continue;
        int passed = 0;
        for (int k = 0; k < w->noptions && !passed; k++)
            passed = r->s[s].done[w->option[k]];
        n += !passed;
    }
    return n;
}

static int related(const registry *r, int s, int c, int with)
{
    reg_result res;
    switch (with) {
    case WITH_ENROLLED: return registry_is_enrolled(r, s, c);
    case WITH_WAITING:  return registry_wait_position(r, s, c) > 0;
    case WITH_PASSED:   return r->s[s].done[c];
    case WITH_ELIGIBLE: return registry_check(r, s, c, &res) == R_OK;
    default:
        return r->s[s].done[c] || registry_is_enrolled(r, s, c) || registry_wait_position(r, s, c) > 0;
    }
}

typedef struct {
    const registry *r;
    int *value;   /* per student, for the sorts that need one */
} order;

static int by_name(const void *ctx, int a, int b)
{
    const registry *r = ((const order *)ctx)->r;
    int d = strcasecmp(r->s[a].name, r->s[b].name);
    return d ? d : strcmp(r->s[a].id, r->s[b].id);
}

int roster_sort_by_name(const registry *r, int *who, int n)
{
    order o = { r, NULL };
    return merge_sort(who, n, by_name, &o);
}

static int by_id(const void *ctx, int a, int b)
{
    const registry *r = ((const order *)ctx)->r;
    return strcmp(r->s[a].id, r->s[b].id);
}

static int by_value(const void *ctx, int a, int b)   /* largest first */
{
    const int *v = ((const order *)ctx)->value;
    return v[a] != v[b] ? (v[a] > v[b] ? -1 : 1) : by_name(ctx, a, b);
}

/* credits: this term's credits; otherwise credits passed */
static int sort_by_value(const registry *r, int *who, int n, int credits)
{
    order o = { r, malloc((size_t)(r->ns ? r->ns : 1) * sizeof(int)) };
    if (!o.value)
        return -1;
    for (int i = 0; i < n; i++)
        o.value[who[i]] = credits ? r->s[who[i]].credits : roster_credits_passed(r, who[i]);
    int rc = merge_sort(who, n, by_value, &o);
    free(o.value);
    return rc;
}

int roster_select(const registry *r, const roster_filter *f, int *out)
{
    int n = 0;
    for (int s = 0; s < r->ns; s++) {
        const student *st = &r->s[s];
        if (!st->active || (f->program != ANY && st->program != f->program) || (f->year && st->year != f->year) ||
            (f->section != ANY && st->section != f->section) ||
            (f->q[0] && !contains_ci(st->name, f->q) && !contains_ci(st->id, f->q)) ||
            (f->status == STATUS_WAITING && !roster_waiting(r, s)) ||
            (f->status == STATUS_IDLE && (st->courses.len || roster_waiting(r, s))) ||
            (f->status == STATUS_BACKLOG && !roster_backlog(r, s)) ||
            (f->course >= 0 && !related(r, s, f->course, f->with)))
            continue;
        out[n++] = s;
    }
    order o = { r, NULL };
    int rc = 0;
    if (f->sort == SORT_NAME)
        rc = roster_sort_by_name(r, out, n);
    else if (f->sort == SORT_ID)
        rc = merge_sort(out, n, by_id, &o);
    else if (f->sort == SORT_CREDITS || f->sort == SORT_PASSED)
        rc = sort_by_value(r, out, n, f->sort == SORT_CREDITS);
    return rc == 0 ? n : -1;
}

/* ---- sections ---- */

static void remember(registry *r)
{
    for (int s = 0; s < r->ns; s++)
        r->s[s].old_section = r->s[s].section;
    r->sections_undo = 1;
}

static int invalid(registry *r, const char *why)
{
    snprintf(r->detail, sizeof r->detail, "%s", why);
    return R_INVALID;
}

static const char *group_name(const registry *r, int p, int year, char *buf, size_t n)
{
    snprintf(buf, n, "%s%syear %d", p >= 0 ? r->p[p].code : "", p >= 0 ? " " : "", year);
    return buf;
}

int sections_make(registry *r, int program, int year, int method, int count, int size,
                  uint32_t seed, int *groups)
{
    *groups = 0;
    r->detail[0] = '\0';
    if (count < 0 || count > SECTIONS_MAX || (!count && size < 1))
        return invalid(r, "give 1 to 26 sections, or a size of at least 1");
    int all = program == ANY || !year;
    int *who = malloc((size_t)(r->ns ? r->ns : 1) * sizeof *who);
    if (!who)
        return R_NOMEM;
    roster_filter f;
    /* first pass checks every group, so a refusal changes nothing */
    for (int pass = 0; pass < 2; pass++) {
        if (pass)
            remember(r);
        for (int p = r->np ? 0 : -1; p < r->np; p++)
            for (int y = 1; y <= 4; y++) {
                if ((program != ANY && p != program) || (year && y != year))
                    continue;
                roster_filter_init(&f);
                f.program = p;
                f.year = y;
                f.sort = method == SPLIT_BALANCED ? SORT_PASSED : SORT_NAME;
                int n = roster_select(r, &f, who);
                if (n < 0) {
                    free(who);
                    return R_NOMEM;
                }
                char name[24];
                group_name(r, p, y, name, sizeof name);
                if (!n) {
                    if (all)
                        continue;
                    free(who);
                    snprintf(r->detail, sizeof r->detail, "%s has no students", name);
                    return R_INVALID;
                }
                int k = count ? count : (n - 1) / size + 1;
                if (all && count && k > n)
                    k = n;   /* small groups get as many sections as they can fill */
                if (k > n || k > SECTIONS_MAX) {
                    free(who);
                    if (k > n)
                        snprintf(r->detail, sizeof r->detail, "%s has %d student%s, too few for %d sections", name, n,
                                 n == 1 ? "" : "s", k);
                    else
                        snprintf(r->detail, sizeof r->detail, "%s would need %d sections of %d; the most is %d", name, k,
                                 size, SECTIONS_MAX);
                    return R_INVALID;
                }
                if (!pass)
                    continue;
                if (method == SPLIT_RANDOM)
                    shuffle(who, n, seed + (uint32_t)((p + 1) * 4 + y));
                for (int i = 0, at = 0; i < k && method != SPLIT_BALANCED; i++)
                    for (int j = n / k + (i < n % k); j > 0; j--)
                        r->s[who[at++]].section = i + 1;
                /* deal in a snake, A..C then C..A, so no section always picks first */
                for (int i = 0; i < n && method == SPLIT_BALANCED; i++)
                    r->s[who[i]].section = 1 + (i / k % 2 ? k - 1 - i % k : i % k);
                ++*groups;
            }
        if (!pass) {
            int any = 0;
            for (int s = 0; s < r->ns && !any; s++)
                any = r->s[s].active && (program == ANY || r->s[s].program == program) && (!year || r->s[s].year == year);
            if (!any) {
                free(who);
                return invalid(r, "there are no students to divide");
            }
        }
    }
    free(who);
    static const char *const how[] = { "alphabetically", "at random", "by credits passed" };
    char name[24] = "";
    if (program == ANY && !year)
        snprintf(name, sizeof name, "every class");
    else if (program == ANY)
        snprintf(name, sizeof name, "every branch, year %d", year);
    else if (all)
        snprintf(name, sizeof name, "every year of %s", r->np ? r->p[program].code : "it");
    else
        group_name(r, program, year, name, sizeof name);
    if (method == SPLIT_RANDOM)
        registry_log(r, "sections", "%s divided at random (draw %u)", name, seed);
    else
        registry_log(r, "sections", "%s divided %s", name, how[method]);
    return R_OK;
}

int sections_move(registry *r, int s, int section)
{
    r->detail[0] = '\0';
    if (section < 0 || section > SECTIONS_MAX)
        return invalid(r, "section must be a letter from A to Z, or empty for none");
    remember(r);
    r->s[s].section = section;
    if (section)
        registry_log(r, "sections", "%s (%s) moved to section %c", r->s[s].name, r->s[s].id, 'A' + section - 1);
    else
        registry_log(r, "sections", "%s (%s) taken out of their section", r->s[s].name, r->s[s].id);
    return R_OK;
}

int sections_clear(registry *r, int program, int year)
{
    int n = 0;
    r->detail[0] = '\0';
    for (int pass = 0; pass < 2; pass++) {
        for (int s = 0; s < r->ns; s++) {
            student *st = &r->s[s];
            if (!st->active || !st->section || (program != ANY && st->program != program) || (year && st->year != year))
                continue;
            if (pass)
                st->section = 0;
            else
                n++;
        }
        if (!n)
            return invalid(r, "there are no sections to clear");
        if (!pass)
            remember(r);
    }
    registry_log(r, "sections", "%d student%s taken out of their sections", n, n == 1 ? "" : "s");
    return R_OK;
}

int sections_undo(registry *r)
{
    if (!r->sections_undo)
        return R_NO_UNDO;
    for (int s = 0; s < r->ns; s++)
        r->s[s].section = r->s[s].old_section;
    r->sections_undo = 0;
    registry_log(r, "sections", "Last change to the sections undone");
    return R_OK;
}

int roster_register(registry *r, const int *who, int n, int c, int dry_run, bulk_result *out)
{
    memset(out, 0, sizeof *out);
    int free_seats = r->c[c].capacity - r->c[c].enrolled;
    r->quiet++;
    for (int year = 4; year >= 1; year--)
        for (int i = 0; i < n; i++) {
            if (r->s[who[i]].year != year)
                continue;
            reg_result res;
            int rc = dry_run ? registry_check(r, who[i], c, &res) : registry_register(r, who[i], c, &res);
            if (rc != R_OK) {
                out->refused++;
                out->reasons[rc]++;
            } else if (dry_run ? free_seats-- > 0 : !res.waitlisted) {
                out->enrolled++;
            } else {
                out->waitlisted++;
            }
        }
    r->quiet--;
    if (!dry_run && out->enrolled + out->waitlisted)
        registry_log(r, "enrolled", "%d student%s registered for %s together: %d got a seat, %d waitlisted",
                     out->enrolled + out->waitlisted, out->enrolled + out->waitlisted == 1 ? "" : "s",
                     r->c[c].code, out->enrolled, out->waitlisted);
    return R_OK;
}
