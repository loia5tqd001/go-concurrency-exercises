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

// BenchmarkCacheDistinctKeys measures parallel updates spread across different shards.
// Sharded locks avoid waiting on unrelated keys.
func BenchmarkCacheDistinctKeys(b *testing.B) {
	cache := NewCache()
	keys := make([]string, 16)
	for i := range keys {
		keys[i] = fmt.Sprintf("%c-key", 'a'+i)
	}

	var seq atomic.Uint64
	b.ReportAllocs()
	b.ResetTimer()
	b.RunParallel(func(pb *testing.PB) {
		k := keys[int(seq.Add(1))%len(keys)]
		for pb.Next() {
			cache.Do(k, func(cur int) int { return cur + 1 })
		}
	})
}

// BenchmarkCacheSameKey measures parallel updates contending on one shard.
func BenchmarkCacheSameKey(b *testing.B) {
	cache := NewCache()
	b.ReportAllocs()
	b.ResetTimer()
	b.RunParallel(func(pb *testing.PB) {
		for pb.Next() {
			cache.Do("hot", func(cur int) int { return cur + 1 })
		}
	})
}
