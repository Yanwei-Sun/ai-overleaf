// Three macOS file calls that Node does not offer. Node-API, so one build works for every Node version.
//
//   swap(a, b)       exchanges two files in one step (renamex_np RENAME_SWAP). The editor writes its text
//                    to a side file and swaps it in. What was at the target a moment before is then in the
//                    side file, so an agent's write that lands in between is never overwritten unseen.
//   copyMeta(a, b)   copies extended attributes and the access list.
//   writers(path)    promise: how many other programs of this user have the file open for writing, to tell
//                    a file that is half written.
//
// Build: clang -O2 -Wall -bundle -undefined dynamic_lookup -I"$(dirname "$(node -p process.execPath)")/../include/node" -o fsextra.node fsextra.c
#include <node_api.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <errno.h>
#include <unistd.h>
#include <copyfile.h>
#include <libproc.h>
#include <sys/stat.h>
#include <sys/file.h>

#define ARGS(n) size_t argc = n; napi_value argv[n]; napi_get_cb_info(env, info, &argc, argv, NULL, NULL);

static char *str(napi_env env, napi_value v) {
  size_t n = 0;
  if (napi_get_value_string_utf8(env, v, NULL, 0, &n) != napi_ok) return NULL;
  char *s = malloc(n + 1);
  napi_get_value_string_utf8(env, v, s, n + 1, &n);
  return s;
}

static napi_value fail(napi_env env, const char *what, int e) {
  const char *code = e == ENOENT ? "ENOENT" : e == EEXIST ? "EEXIST" : e == EXDEV ? "EXDEV" : e == EACCES ? "EACCES"
    : e == EPERM ? "EPERM" : e == ENOTSUP ? "ENOTSUP" : e == ENOSPC ? "ENOSPC" : e == EINVAL ? "EINVAL" : "EIO";
  char msg[256];
  snprintf(msg, sizeof msg, "%s: %s, %s", code, strerror(e), what);
  napi_throw_error(env, code, msg);
  return NULL;
}

static napi_value two(napi_env env, napi_callback_info info, int swap) {
  ARGS(2)
  char *a = argc > 0 ? str(env, argv[0]) : NULL, *b = argc > 1 ? str(env, argv[1]) : NULL;
  if (!a || !b) { free(a); free(b); napi_throw_type_error(env, "EINVAL", "two paths expected"); return NULL; }
  int r = swap ? renamex_np(a, b, RENAME_SWAP) : copyfile(a, b, NULL, COPYFILE_XATTR | COPYFILE_ACL), e = errno;
  free(a); free(b);
  return r ? fail(env, swap ? "swap" : "copyfile", e) : NULL;
}
static napi_value Swap(napi_env env, napi_callback_info info) { return two(env, info, 1); }
static napi_value CopyMeta(napi_env env, napi_callback_info info) { return two(env, info, 0); }

// Looking through all processes takes tens of milliseconds, so it runs off the main thread.
typedef struct { char *path; int n; napi_deferred done; napi_async_work work; } Job;

static int writes(pid_t pid, const struct stat *st) {
  int size = proc_pidinfo(pid, PROC_PIDLISTFDS, 0, NULL, 0), found = 0;
  if (size <= 0) return 0;
  struct proc_fdinfo *fd = malloc(size);
  size = proc_pidinfo(pid, PROC_PIDLISTFDS, 0, fd, size);
  for (int i = 0; i < size / (int)sizeof *fd && !found; i++) {
    struct vnode_fdinfo v;
    if (fd[i].proc_fdtype != PROX_FDTYPE_VNODE || proc_pidfdinfo(pid, fd[i].proc_fd, PROC_PIDFDVNODEINFO, &v, sizeof v) < (int)sizeof v) continue;
    found = (v.pfi.fi_openflags & FWRITE) && v.pvi.vi_stat.vst_ino == st->st_ino && v.pvi.vi_stat.vst_dev == (uint32_t)st->st_dev;
  }
  free(fd);
  return found;
}

static void run(napi_env env, void *data) {
  Job *j = data;
  struct stat st;
  pid_t pids[8192];
  int n = j->path && !stat(j->path, &st) ? proc_listallpids(pids, sizeof pids) : 0;
  for (int i = 0; i < n; i++) if (pids[i] > 0 && pids[i] != getpid()) j->n += writes(pids[i], &st);
}

static void done(napi_env env, napi_status status, void *data) {
  Job *j = data;
  napi_value n;
  napi_create_int32(env, j->n, &n);
  napi_resolve_deferred(env, j->done, n);
  napi_delete_async_work(env, j->work);
  free(j->path); free(j);
}

static napi_value Writers(napi_env env, napi_callback_info info) {
  ARGS(1)
  Job *j = calloc(1, sizeof *j);
  j->path = argc > 0 ? str(env, argv[0]) : NULL;
  napi_value promise, name;
  napi_create_promise(env, &j->done, &promise);
  napi_create_string_utf8(env, "writers", NAPI_AUTO_LENGTH, &name);
  napi_create_async_work(env, NULL, name, run, done, j, &j->work);
  napi_queue_async_work(env, j->work);
  return promise;
}

NAPI_MODULE_INIT() {
  napi_property_descriptor d[] = {
    { "swap", NULL, Swap, NULL, NULL, NULL, napi_enumerable, NULL },
    { "copyMeta", NULL, CopyMeta, NULL, NULL, NULL, napi_enumerable, NULL },
    { "writers", NULL, Writers, NULL, NULL, NULL, napi_enumerable, NULL },
  };
  napi_define_properties(env, exports, sizeof d / sizeof *d, d);
  return exports;
}
