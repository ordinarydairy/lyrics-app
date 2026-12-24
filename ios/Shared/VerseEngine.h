// The lyric engine in crates/verse-core. See crates/verse-core/src/ffi.rs.
#include <stdint.h>

void verse_request(const char *request, uint64_t token, void (*done)(uint64_t token, const char *reply));
