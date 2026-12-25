//////////////////////////////////////////////////////////////////////
//
// DO NOT EDIT THIS PART
// Your task is to edit `main.go`
//

package main

import "testing"

// BenchmarkPoolSubmit measures fast-path submission and overload rejection overhead.
func BenchmarkPoolSubmit(b *testing.B) {
	q := NewQueue(2, 64)
	res := make(chan int, 1)
	job := Job{
		Run:    func() int { return 1 },
		Result: res,
	}

	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		if err := q.Submit(job); err == nil {
			<-res
		}
	}
}
