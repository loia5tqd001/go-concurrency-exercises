# Actor Model: A Bank Account With No Locks

`Account` must handle `Deposit`, `Withdraw`, and `Balance` safely from
many goroutines without any locks.

Today in [main.go](./main.go), `balance` is read and written directly
with no synchronization, and `Withdraw` never checks funds:

```
today: goroutine A ┐
       goroutine B ┼─▶ read/write a.balance directly ─▶ races
       goroutine C ┘

goal: goroutine A ┐   request            actor goroutine
      goroutine B ┼─▶ {op, amt, reply} ─▶ owns balance, 1 by 1
      goroutine C ┘                     │
                  ◀────────── reply ────┘
```

## Your task

Rewrite `Account` in [main.go](./main.go) using the actor pattern to
pass [check_test.go](./check_test.go):

- `NewAccount(initial int)` starts one long-lived goroutine that owns
  `balance` exclusively and serves requests from a channel one by one.
- `Deposit`, `Withdraw`, and `Balance` send a request and wait for a
  reply (if `Deposit` uses a reply channel, it must receive the reply so
  unbuffered replies never wedge the actor).
- Reject withdrawals exceeding `balance` with `ErrInsufficientFunds` and
  leave `balance` unchanged.
- Implement `Close()` to stop the actor goroutine cleanly.
- No locks or atomics: `TestMainDoesNotUseLocks` parses `main.go`'s AST
  and rejects `sync.Mutex`, `sync.RWMutex`, `sync.Map`, and `sync/atomic`.
  (Using `sync.WaitGroup` in `main()` is fine.)

Keep these signatures:

```go
func NewAccount(initial int) *Account
func (a *Account) Deposit(amount int)
func (a *Account) Withdraw(amount int) error
func (a *Account) Balance() int
func (a *Account) Close()
```

## Test your solution

```
go test
go test -race
```
