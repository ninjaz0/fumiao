(set-logic QF_NIA)
(define-fun price-units ((whole Int) (micros Int)) Int
  (+ (* whole 1000000000000) (* micros 1000000)))
(define-fun charge ((whole Int) (micros Int) (tokens Int)) Int
  (* tokens (div (price-units whole micros) 1000000)))

; Symbolic obligations
(declare-const whole Int)
(declare-const micros Int)
(declare-const first Int)
(declare-const second Int)
(assert (and (>= whole 0) (<= 0 micros 999999) (>= first 0) (>= second 0)))
(check-sat)
(assert (or
  (distinct (* 1000000 (charge whole micros first)) (* first (price-units whole micros)))
  (distinct (charge whole micros (+ first second)) (+ (charge whole micros first) (charge whole micros second)))
  (and (> first 0) (> (price-units whole micros) 0) (<= (charge whole micros first) 0))))
(check-sat)
