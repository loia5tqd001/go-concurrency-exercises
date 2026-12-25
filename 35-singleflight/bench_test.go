//////////////////////////////////////////////////////////////////////
//
// DO NOT EDIT THIS PART
// Your task is to edit `main.go`
//

package main

import (
	"fmt"
	"sync/atomic"
	"testing"
)

// BenchmarkSingleflightUniqueKeys measures overhead when every caller uses a distinct key.
func BenchmarkSingleflightUniqueKeys(b *testing.B) {
	var g Group
	var seq atomic.Uint64
	b.ReportAllocs()
	b.ResetTimer()
	b.RunParallel(func(pb *testing.PB) {
		k := fmt.Sprintf("key-%d", seq.Add(1))
		for pb.Next() {
			_, _, _ = g.Do(k, func() (int, error) { return 42, nil })
		}
	})
}

// BenchmarkSingleflightSharedKey measures dedupe overhead when callers share one key.
func BenchmarkSingleflightSharedKey(b *testing.B) {
	var g Group
	b.ReportAllocs()
	b.ResetTimer()
	b.RunParallel(func(pb *testing.PB) {
		for pb.Next() {
			_, _, _ = g.Do("hot", func() (int, error) { return 42, nil })
		}
	})
}
