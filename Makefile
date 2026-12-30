CC      = clang
CFLAGS  = -std=c11 -Wall -Wextra -Wpedantic -O2 -D_POSIX_C_SOURCE=200809L
ASFLAGS = -std=c11 -Wall -Wextra -Wpedantic -O1 -g -D_POSIX_C_SOURCE=200809L \
          -fsanitize=address,undefined -fno-omit-frame-pointer

LIB_SRC  = src/hash.c src/heap.c src/list.c src/queue.c src/stack.c src/tree.c src/trie.c \
           src/graph.c src/registry.c src/sort.c src/roster.c src/import.c src/plan.c src/bench.c src/json.c src/http.c src/export.c
HDRS     = $(wildcard src/*.h)
TEST_SRC = tests/test_main.c tests/test_ds.c tests/test_tree.c tests/test_graph.c \
           tests/test_registry.c tests/test_roster.c tests/test_import.c tests/test_plan.c tests/test_scheme.c tests/test_json.c tests/test_http.c tests/test_export.c

PORT ?= 8110

.PHONY: all run test asan bench clean

all: build/courseflow

build/courseflow: $(LIB_SRC) src/main.c $(HDRS) | build
	$(CC) $(CFLAGS) -o $@ $(LIB_SRC) src/main.c -lm

build/tests: $(LIB_SRC) $(TEST_SRC) $(HDRS) tests/test.h | build
	$(CC) $(CFLAGS) -Isrc -o $@ $(LIB_SRC) $(TEST_SRC) -lm

build/asan/courseflow: $(LIB_SRC) src/main.c $(HDRS) | build/asan
	$(CC) $(ASFLAGS) -o $@ $(LIB_SRC) src/main.c -lm

build/asan/tests: $(LIB_SRC) $(TEST_SRC) $(HDRS) tests/test.h | build/asan
	$(CC) $(ASFLAGS) -Isrc -o $@ $(LIB_SRC) $(TEST_SRC) -lm

build build/asan:
	mkdir -p $@

run: build/courseflow
	./build/courseflow --port $(PORT)

test: build/tests
	./build/tests

asan: build/asan/tests build/asan/courseflow
	ASAN_OPTIONS=detect_leaks=0 ./build/asan/tests

bench: build/courseflow
	./build/courseflow --bench 16000

clean:
	rm -rf build
