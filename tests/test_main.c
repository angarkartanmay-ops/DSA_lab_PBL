#include "test.h"

int test_failures = 0;
int test_checks = 0;

static void run(const char *name, void (*fn)(void))
{
    int before = test_failures;
    fn();
    printf("%-9s %s\n", name, test_failures == before ? "ok" : "FAILED");
}

int main(void)
{
    run("ds", test_ds);
    run("tree", test_tree);
    run("graph", test_graph);
    run("registry", test_registry);
    run("roster", test_roster);
    run("import", test_import);
    run("plan", test_plan);
    run("scheme", test_scheme);
    run("json", test_json);
    run("http", test_http);
    run("export", test_export);
    printf("%d checks, %d failures\n", test_checks, test_failures);
    return test_failures ? 1 : 0;
}
