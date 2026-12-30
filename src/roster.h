#ifndef ROSTER_H
#define ROSTER_H

#include <stdint.h>

#include "registry.h"

/* Choosing students and dividing them into sections. A section belongs to one
 * branch and year: CS year 1 has its own A, B, C. */

#define SECTIONS_MAX 26   /* A to Z */
#define ANY (-2)          /* program and section: no restriction */

enum { WITH_ANY, WITH_ENROLLED, WITH_WAITING, WITH_PASSED, WITH_ELIGIBLE };
enum { STATUS_ANY, STATUS_WAITING, STATUS_IDLE, STATUS_BACKLOG };
enum { SORT_ADDED, SORT_NAME, SORT_ID, SORT_CREDITS, SORT_PASSED };

typedef struct {
    char q[NAME_MAX_CHARS * 4 + 4];   /* part of a name or id */
    int program;     /* index, or ANY */
    int year;        /* 0: any */
    int section;     /* 1..SECTIONS_MAX, 0: students without one, ANY */
    int course;      /* index, or -1 */
    int with;        /* how the student relates to course */
    int status, sort;
} roster_filter;

void roster_filter_init(roster_filter *f);
/* Sets one criterion from text ("program" "CS", "section" "B" or "none", ...).
 * Empty text means no restriction. -1 if the value is not usable. */
int roster_filter_set(const registry *r, roster_filter *f, const char *key, const char *value);

/* Indices of the active students that match, in the chosen order. out has
 * room for r->ns. Returns the count, -1 on OOM. */
int roster_select(const registry *r, const roster_filter *f, int *out);

/* Rows of the scheme from semesters before the current one with nothing
 * passed: courses the student still has to clear. */
int roster_backlog(const registry *r, int s);
int roster_sort_by_name(const registry *r, int *who, int n);
int roster_waiting(const registry *r, int s);
int roster_credits_passed(const registry *r, int s);

enum { SPLIT_ALPHABETICAL, SPLIT_RANDOM, SPLIT_BALANCED };

/* Divides the students of a branch and year (ANY and 0: each branch and year
 * on its own) into count sections, or into as many as needed for at most size
 * students each when count is 0. Sizes differ by at most one.
 *   alphabetical  the first names in A, the next in B, ...
 *   random        a shuffle with the given seed
 *   balanced      sections with a similar spread of credits passed
 * R_OK or R_INVALID with r->detail set; *groups counts what was divided. */
int sections_make(registry *r, int program, int year, int method, int count, int size,
                  uint32_t seed, int *groups);
int sections_move(registry *r, int s, int section);
int sections_clear(registry *r, int program, int year);
/* Back to the sections before the last make, move or clear. */
int sections_undo(registry *r);

typedef struct {
    int enrolled, waitlisted, refused;
    int reasons[R_NOMEM + 1];   /* refusals by reason */
} bulk_result;

/* Registers every student of the list for c, higher years first. With dry_run
 * nothing changes and the result says what would happen. */
int roster_register(registry *r, const int *who, int n, int c, int dry_run, bulk_result *out);

#endif
