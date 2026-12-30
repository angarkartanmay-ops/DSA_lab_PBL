#include "export.h"

#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "roster.h"
#include "sort.h"

void csv_field(sbuf *b, const char *s)
{
    int formula = *s && strchr("=+-@\t\r", *s) != NULL;
    int quote = formula || strpbrk(s, ",\"\r\n") != NULL;
    if (quote)
        sb_putc(b, '"');
    if (formula)
        sb_putc(b, '\'');
    for (; *s; s++) {
        if (*s == '"')
            sb_putc(b, '"');
        sb_putc(b, *s);
    }
    if (quote)
        sb_putc(b, '"');
}

static void header(sbuf *b, const char *columns)
{
    sb_puts(b, "\xEF\xBB\xBF");   /* byte order mark: Excel then reads UTF-8 */
    sb_puts(b, columns);
    sb_puts(b, "\r\n");
}

static void cell(sbuf *b, const char *s)
{
    sb_putc(b, ',');
    csv_field(b, s);
}

static void number(sbuf *b, int v)
{
    sb_printf(b, ",%d", v);
}

/* The list being built for one cell. */
static const char *text(const sbuf *t)
{
    return t->len ? t->buf : "";
}

static void add(sbuf *t, const char *between, const char *word)
{
    if (t->len)
        sb_puts(t, between);
    sb_puts(t, word);
}

static int enrolled_course(const list_node *n)
{
    return (int)((intptr_t)n->data - 1);
}

static const char *section_name(const registry *r, int s, char out[2])
{
    out[0] = r->s[s].section ? (char)('A' + r->s[s].section - 1) : '\0';
    out[1] = '\0';
    return out;
}

void export_students_csv(sbuf *b, const registry *r, const int *who, int n)
{
    header(b, "id,name,year,program,section,semester,credits_this_term,credits_passed,enrolled,waitlisted,passed,planned");
    sbuf t;
    sb_init(&t);
    for (int i = 0; i < n; i++) {
        int s = who[i];
        const student *st = &r->s[s];
        char sec[2];
        int passed = 0;
        for (int c = 0; c < r->nc; c++)
            passed += st->done[c] ? r->c[c].credits : 0;
        csv_field(b, st->id);
        cell(b, st->name);
        number(b, st->year);
        cell(b, st->program >= 0 ? r->p[st->program].code : "");
        cell(b, section_name(r, s, sec));
        number(b, registry_semester(r, s));
        number(b, st->credits);
        number(b, passed);

        t.len = 0;
        for (const list_node *n = st->courses.head; n; n = n->next)
            add(&t, " ", r->c[enrolled_course(n)].code);
        cell(b, text(&t));

        t.len = 0;
        for (int c = 0; c < r->nc; c++) {
            int pos = registry_wait_position(r, s, c);
            if (!pos)
                continue;
            add(&t, "; ", r->c[c].code);
            sb_printf(&t, " (position %d)", pos);
        }
        cell(b, text(&t));

        t.len = 0;
        for (int c = 0; c < r->nc; c++)
            if (st->done[c])
                add(&t, " ", r->c[c].code);
        cell(b, text(&t));

        t.len = 0;
        for (int term = 1; term <= MAX_TERMS; term++) {
            int any = 0;
            for (int c = 0; c < r->nc; c++) {
                if (st->plan[c] != term)
                    continue;
                if (!any++)
                    sb_printf(&t, "%sTerm %d:", t.len ? "; " : "", term);
                sb_printf(&t, " %s", r->c[c].code);
            }
        }
        cell(b, text(&t));
        sb_puts(b, "\r\n");
    }
    b->oom |= t.oom;
    sb_free(&t);
}

void export_courses_csv(sbuf *b, const registry *r)
{
    header(b, "code,title,semester,credits,L,T,P,seats,enrolled,waitlisted,days,starts,ends,prerequisites");
    sbuf t;
    sb_init(&t);
    for (int c = 0; c < r->nc; c++) {
        const course *co = &r->c[c];
        char days[32];
        days_text(co->days, days, sizeof days);
        csv_field(b, co->code);
        cell(b, co->title);
        number(b, co->semester);
        number(b, co->credits);
        for (int i = 0; i < 3; i++)
            number(b, co->ltp[i]);
        number(b, co->capacity);
        number(b, co->enrolled);
        number(b, (int)co->waitlist.len);
        cell(b, days);
        sb_printf(b, ",%02d:00,%02d:00", co->start, co->start + co->len);
        t.len = 0;
        for (int i = 0; i < r->g.pre[c].n; i++)
            add(&t, " ", r->c[r->g.pre[c].v[i]].code);
        cell(b, text(&t));
        sb_puts(b, "\r\n");
    }
    b->oom |= t.oom;
    sb_free(&t);
}

static int by_class(const void *ctx, int a, int b)
{
    const student *x = &((const registry *)ctx)->s[a], *y = &((const registry *)ctx)->s[b];
    if (x->program != y->program)
        return x->program - y->program;
    if (x->year != y->year)
        return x->year - y->year;
    /* students without a section come last */
    return (x->section ? x->section : SECTIONS_MAX + 1) - (y->section ? y->section : SECTIONS_MAX + 1);
}

void export_sections_csv(sbuf *b, const registry *r, const int *who, int n)
{
    header(b, "program,year,section,roll,id,name");
    int *order = malloc((size_t)(n ? n : 1) * sizeof *order), roll = 0;
    if (!order) {
        b->oom = 1;
        return;
    }
    memcpy(order, who, (size_t)n * sizeof *order);
    /* the sort is stable, so within a section the names stay in order */
    b->oom |= roster_sort_by_name(r, order, n) != 0 || merge_sort(order, n, by_class, r) != 0;
    for (int i = 0; i < n; i++) {
        const student *st = &r->s[order[i]];
        char sec[2];
        roll = i && by_class(r, order[i - 1], order[i]) == 0 ? roll + 1 : 1;
        csv_field(b, st->program >= 0 ? r->p[st->program].code : "");
        number(b, st->year);
        cell(b, section_name(r, order[i], sec));
        if (st->section)
            number(b, roll);
        else
            sb_putc(b, ',');
        cell(b, st->id);
        cell(b, st->name);
        sb_puts(b, "\r\n");
    }
    free(order);
}

void export_registrations_csv(sbuf *b, const registry *r, const int *who, int n)
{
    header(b, "student_id,student_name,course_code,course_title,status,detail");
    for (int i = 0; i < n; i++) {
        int s = who[i];
        const student *st = &r->s[s];
        for (int c = 0; c < r->nc; c++) {
            const char *status = NULL;
            char detail[24] = "";
            int pos;
            if (registry_is_enrolled(r, s, c)) {
                status = "enrolled";
            } else if ((pos = registry_wait_position(r, s, c)) != 0) {
                status = "waitlisted";
                snprintf(detail, sizeof detail, "position %d", pos);
            } else if (st->done[c]) {
                status = "passed";
            } else if (st->plan[c]) {
                status = "planned";
                snprintf(detail, sizeof detail, "term %d", st->plan[c]);
            }
            if (!status)
                continue;
            csv_field(b, st->id);
            cell(b, st->name);
            cell(b, r->c[c].code);
            cell(b, r->c[c].title);
            cell(b, status);
            cell(b, detail);
            sb_puts(b, "\r\n");
        }
    }
}

/* "[...]" of the course codes for which pick() is true. */
static void code_array(sbuf *b, const registry *r, int s, int (*pick)(const registry *, int, int))
{
    int first = 1;
    sb_putc(b, '[');
    for (int c = 0; c < r->nc; c++) {
        if (!pick(r, s, c))
            continue;
        if (!first)
            sb_putc(b, ',');
        first = 0;
        json_str(b, r->c[c].code);
    }
    sb_putc(b, ']');
}

static int has_passed(const registry *r, int s, int c)
{
    return r->s[s].done[c];
}

static void json_course(sbuf *b, const registry *r, int c)
{
    const course *co = &r->c[c];
    char days[32];
    days_text(co->days, days, sizeof days);
    sb_puts(b, "{\"code\":");
    json_str(b, co->code);
    sb_puts(b, ",\"title\":");
    json_str(b, co->title);
    sb_printf(b, ",\"semester\":%d,\"credits\":%d,\"seats\":%d,\"days\":", co->semester, co->credits, co->capacity);
    json_str(b, days);
    sb_printf(b, ",\"start\":%d,\"hours\":%d,\"prerequisites\":[", co->start, co->len);
    for (int i = 0; i < r->g.pre[c].n; i++) {
        if (i)
            sb_putc(b, ',');
        json_str(b, r->c[r->g.pre[c].v[i]].code);
    }
    sb_puts(b, "]}");
}

static void json_student(sbuf *b, const registry *r, int s)
{
    const student *st = &r->s[s];
    sb_puts(b, "{\"id\":");
    json_str(b, st->id);
    sb_puts(b, ",\"name\":");
    json_str(b, st->name);
    sb_puts(b, ",\"program\":");
    json_str(b, st->program >= 0 ? r->p[st->program].code : "");
    char sec[2];
    sb_puts(b, ",\"section\":");
    json_str(b, section_name(r, s, sec));
    sb_printf(b, ",\"year\":%d,\"passed\":", st->year);
    code_array(b, r, s, has_passed);
    sb_puts(b, ",\"enrolled\":");
    code_array(b, r, s, registry_is_enrolled);

    int first = 1;
    sb_puts(b, ",\"waitlisted\":[");
    for (int c = 0; c < r->nc; c++) {
        int pos = registry_wait_position(r, s, c);
        if (!pos)
            continue;
        sb_puts(b, first ? "{\"course\":" : ",{\"course\":");
        first = 0;
        json_str(b, r->c[c].code);
        sb_printf(b, ",\"position\":%d}", pos);
    }
    first = 1;
    sb_puts(b, "],\"plan\":[");
    for (int term = 1; term <= MAX_TERMS; term++)
        for (int c = 0; c < r->nc; c++) {
            if (st->plan[c] != term)
                continue;
            sb_puts(b, first ? "{\"course\":" : ",{\"course\":");
            first = 0;
            json_str(b, r->c[c].code);
            sb_printf(b, ",\"term\":%d}", term);
        }
    sb_puts(b, "]}");
}

void export_json(sbuf *b, const registry *r)
{
    sb_puts(b, "{\"courses\":[");
    for (int c = 0; c < r->nc; c++) {
        sb_puts(b, c ? ",\n" : "\n");
        json_course(b, r, c);
    }
    sb_puts(b, "\n],\"students\":[");
    int first = 1;
    for (int s = 0; s < r->ns; s++) {
        if (!r->s[s].active)
            continue;
        sb_puts(b, first ? "\n" : ",\n");
        first = 0;
        json_student(b, r, s);
    }
    sb_puts(b, "\n],\"activity\":[");   /* oldest first */
    for (const list_node *n = r->log.head; n; n = n->next) {
        const log_entry *e = n->data;
        sb_printf(b, "%s{\"seq\":%ld,\"kind\":", n == r->log.head ? "\n" : ",\n", e->seq);
        json_str(b, e->kind);
        sb_puts(b, ",\"text\":");
        json_str(b, e->text);
        sb_putc(b, '}');
    }
    sb_puts(b, "\n]}\n");
}
