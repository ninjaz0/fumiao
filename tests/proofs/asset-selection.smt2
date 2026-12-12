(set-logic QF_LIA)
(define-fun capacity ((cap Int) (hidden Int) (visible Int)) Int
  (ite (< visible (- cap hidden)) visible (- cap hidden)))
(define-fun checked ((cap Int) (hidden Int) (visible Int) (s Int)) Bool
  (and (> s 0) (>= s (capacity cap hidden visible))))
(define-fun toggle ((cap Int) (hidden Int) (visible Int) (s Int)) Int
  (ite (checked cap hidden visible s) 0
       (+ s (ite (< (- visible s) (- cap hidden s))
                 (- visible s) (- cap hidden s)))))

; Symbolic obligations
(declare-const cap Int)
(declare-const hidden Int)
(declare-const visible Int)
(declare-const selected Int)
(assert (and (> cap 0) (>= hidden 0) (>= visible 0)
             (<= 0 selected visible) (<= (+ hidden selected) cap)))
(define-fun full () Bool (checked cap hidden visible selected))
(define-fun next () Int (toggle cap hidden visible selected))
(define-fun reachable () Int (capacity cap hidden visible))
(check-sat)
(assert (or
  (distinct full (and (> reachable 0) (= selected reachable)))
  (distinct full (and (> selected 0) (or (= selected visible) (= (+ hidden selected) cap))))
  (< next 0) (> next reachable)
  (and full (distinct next 0))
  (and (not full) (or (distinct next reachable) (distinct (toggle cap hidden visible next) 0)))))
(check-sat)
