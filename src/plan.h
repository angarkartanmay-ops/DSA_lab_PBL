#ifndef PLAN_H
#define PLAN_H

#include <stddef.h>

#include "registry.h"

/* A student's semester plan maps each remaining course to a future term
 * (1 = next term). Courses passed or taken this term count as done for
 * prerequisites. A course with a semester only fits terms that fall in that
 * semester or a later one of the same parity. Slots repeat every year. */

enum { PLAN_PREREQ, PLAN_CLASH, PLAN_CREDITS, PLAN_TAKEN, PLAN_SEMESTER, PLAN_CHOICE };

typedef struct {
    int kind;
    int course;     /* -1 for PLAN_CREDITS */
    int other;      /* the missing prerequisite, the clashing course or the other choice */
    int term;
    int credits;    /* PLAN_CREDITS: the term's total */
} plan_issue;

#define PLAN_ISSUES_MAX 256

/* Everything wrong with the current plan; returns the count (up to max). */
int plan_issues(const registry *r, int s, plan_issue *out, int max);
void plan_issue_text(const registry *r, const plan_issue *is, char *buf, size_t n);
int plan_term_credits(const registry *r, int s, int term);
int plan_last_term(const registry *r, int s);

/* The student's semester in a term: 1 is the one after the current. */
int plan_term_semester(const registry *r, int s, int term);

/* Earliest term c could be added to: one after its latest planned
 * prerequisite, in a semester when it runs. 0 when a prerequisite is neither passed, taken this term
 * nor planned; those prerequisites are written to blocked. */
int plan_min_term(const registry *r, int s, int c, int *blocked, int max, int *nblocked);

/* Add or move a course. Refused with R_PLAN (reason in r->detail) when it
 * would create a problem the plan did not already have. */
int plan_place(registry *r, int s, int c, int term);
int plan_unplace(registry *r, int s, int c);
int plan_clear(registry *r, int s);

/* Rebuilds the plan for every remaining course, at most max_credits per
 * term. Where the scheme offers a choice, the first option from another
 * department is taken. Each term takes courses in priority order from a heap: longest
 * chain of courses still depending on it first, then more credits. */
int plan_auto(registry *r, int s, int max_credits, int *terms);

#endif
