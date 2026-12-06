# Circuit Breaker: Protecting a Flaky Payment Gateway

`CircuitBreaker` wraps calls to a flaky `PaymentGateway` in
[mockgateway.go](./mockgateway.go). Right now in [main.go](./main.go),
every call goes straight to the gateway. Even a failing gateway
stalls callers and takes more load:

```
caller ──▶ Execute ──▶ gateway.Charge ──▶ result
```

## Your task

Turn `CircuitBreaker` in [main.go](./main.go) into a thread-safe
three-state breaker that passes all tests in [check_test.go](./check_test.go):

```
 CLOSED
   │  5 consecutive failures
   ▼
  OPEN
   │  cooldown (2s) elapses
   ▼
HALF-OPEN ─── trial succeeds ───▶ CLOSED (reset fail count)
   │
   └─ trial fails, new cooldown ─▶ OPEN
```

- **Closed** (initial): send calls to `gateway.Charge`. Reset the failure
  count on success. After **5 consecutive failures**, move to **Open**. Do
  **not** hold the breaker lock across `gateway.Charge`, so concurrent Closed
  calls never serialize behind slow calls.
- **Open**: reject calls immediately with `ErrCircuitOpen` without calling
  the gateway. After **2 seconds** of cooldown, transition to
  **Half-Open**.
- **Half-Open**: admit one trial call; reject other callers with
  `ErrCircuitOpen` while it runs. Success closes the breaker; failure
  reopens it with a fresh 2s cooldown.
- Keep `ErrCircuitOpen` exported so callers match with `errors.Is`.

Keep these signatures:

```go
func NewCircuitBreaker(gateway *PaymentGateway) *CircuitBreaker
func (cb *CircuitBreaker) Execute(amountCents int) error
```

## Test your solution

```
go test
go test -race
```
