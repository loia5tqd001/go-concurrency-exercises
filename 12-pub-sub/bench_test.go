//////////////////////////////////////////////////////////////////////
//
// DO NOT EDIT THIS PART
// Your task is to edit `main.go`
//

package main

import (
	"sync"
	"testing"
)

// BenchmarkEventBusPublish measures fan-out cost across four active subscribers.
// Each subscriber drains its channel so sends do not stall.
func BenchmarkEventBusPublish(b *testing.B) {
	const subscribers = 4

	bus := NewEventBus()
	stop := make(chan struct{})
	var wg sync.WaitGroup
	subs := make([]<-chan Event, subscribers)
	for i := range subs {
		ch := bus.Subscribe()
		subs[i] = ch
		wg.Add(1)
		go func(c <-chan Event) {
			defer wg.Done()
			for {
				select {
				case _, ok := <-c:
					if !ok {
						return
					}
				case <-stop:
					return
				}
			}
		}(ch)
	}

	ev := Event{Topic: "orders", Data: "payload"}
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		bus.Publish(ev)
	}
	b.StopTimer()

	for _, ch := range subs {
		bus.Unsubscribe(ch)
	}
	close(stop)
	wg.Wait()
}
