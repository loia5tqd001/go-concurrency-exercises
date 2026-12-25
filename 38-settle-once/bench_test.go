//////////////////////////////////////////////////////////////////////
//
// DO NOT EDIT THIS PART
// Your task is to edit `main.go`
//

package main

import "testing"

// BenchmarkResponderComplete measures the uncontended cost of settling one Responder.
func BenchmarkResponderComplete(b *testing.B) {
	noop := func(string) {}
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		r := NewResponder(noop)
		r.Complete("ok")
	}
}

// BenchmarkResponderContended measures losing and winning paths racing on one Responder.
func BenchmarkResponderContended(b *testing.B) {
	r := NewResponder(func(string) {})
	b.ReportAllocs()
	b.ResetTimer()
	b.RunParallel(func(pb *testing.PB) {
		toggle := false
		for pb.Next() {
			if toggle {
				r.Complete("ok")
			} else {
				r.Timeout()
			}
			toggle = !toggle
		}
	})
}
