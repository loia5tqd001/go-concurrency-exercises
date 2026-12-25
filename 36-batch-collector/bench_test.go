//////////////////////////////////////////////////////////////////////
//
// DO NOT EDIT THIS PART
// Your task is to edit `main.go`
//

package main

import (
	"context"
	"testing"
	"time"
)

// BenchmarkBatchCollectorAdd measures concurrent Add throughput with a fast batch handler.
func BenchmarkBatchCollectorAdd(b *testing.B) {
	fn := func(requests []int) ([]int, error) {
		out := make([]int, len(requests))
		for i, r := range requests {
			out[i] = r + 1
		}
		return out, nil
	}

	// Keep MaxWait non-zero so single-threaded runners still flush batches.
	c := NewCollector(Config{MaxBatchSize: 16, MaxWait: time.Millisecond}, fn)
	b.ReportAllocs()
	b.ResetTimer()
	b.RunParallel(func(pb *testing.PB) {
		i := 0
		for pb.Next() {
			<-c.Add(i)
			i++
		}
	})
	b.StopTimer()
	_ = c.Close(context.Background())
}
