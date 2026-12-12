; The state is the committed row for a single public canvas key.
; Separate transactions on a live row take turns at the parent row lock.
(set-logic ALL)
(set-option :timeout 10000)
(declare-datatype Canvas ((canvas (row-id Int) (revision Int) (content String))))

(define-fun valid ((state Canvas)) Bool
  (<= 1 (revision state) 2147483647))

; `ready` covers the remaining authorization, validation, work and commit.
; A no-op, an overflow or a transaction that aborts leaves the state intact.
(define-fun save ((state Canvas) (expected Int) (draft String) (ready Bool)) Canvas
  (ite (and ready (= expected (revision state)) (< (revision state) 2147483647))
       (canvas (row-id state) (+ (revision state) 1) draft)
       state))

(declare-const initial Canvas)
(declare-const expected Int)
(declare-const draft String)
(declare-const ready Bool)
(declare-sort Key 0)
(declare-const original-key Key)
(declare-const replacement-key Key)
(assert (distinct original-key replacement-key))
(assert (valid initial))
; The assumptions for the live-row proof admit a state.
(check-sat)

; Inductive step. Preserve row identity and the revision range. A mutation
; has the caller's expected revision as its pre-state and advances it once.
(define-fun next () Canvas (save initial expected draft ready))
(push)
(assert (or (not (valid next))
            (distinct (row-id next) (row-id initial))
            (< (revision next) (revision initial))
            (and (distinct next initial)
                 (or (distinct expected (revision initial))
                     (distinct (revision next) (+ (revision initial) 1))
                     (distinct (content next) draft)))))
(check-sat)
(pop)

; Both clients use the same basis. The variables name lock order, so either
; client may be first. The second can commit if the first left the row intact.
(declare-const first-draft String)
(declare-const second-draft String)
(declare-const first-ready Bool)
(declare-const second-ready Bool)
(define-fun after-first () Canvas
  (save initial (revision initial) first-draft first-ready))
(define-fun after-second () Canvas
  (save after-first (revision initial) second-draft second-ready))
(push)
(assert (and (distinct after-first initial) (distinct after-second after-first)))
(check-sat)
(pop)

(define-fun old-row () Canvas (save (canvas 1 1 "Old canvas") 1 "Old saved title" true))
(define-fun replacement () Canvas (save (canvas 2 1 "Recreated canvas") 1 "New saved title" true))
(define-fun stale-put () Canvas (save replacement (revision old-row) "Old tab draft" true))
(push)
(assert (and (distinct (row-id old-row) (row-id replacement))
             (= (revision old-row) (revision replacement))
             (distinct (content replacement) (content stale-put))
             (= (content stale-put) "Old tab draft")))
(check-sat)
(pop)

(define-fun save-at ((target Key) (live Key) (state Canvas) (basis Int) (text String)) Canvas
  (ite (= target live) (save state basis text true) state))
(assert (distinct (save-at original-key replacement-key initial expected draft) initial))
(check-sat)
