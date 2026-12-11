(set-logic QF_NIA)
(declare-const whole Int)
(declare-const micros Int)
(declare-const first Int)
(declare-const second Int)
(assert (and (>= whole 0) (<= 0 micros 999999) (>= first 0) (>= second 0)))

(define-fun price-units () Int (+ (* whole 1000000000000) (* micros 1000000)))
(define-fun charge ((tokens Int)) Int (* tokens (div price-units 1000000)))

(check-sat)
(assert (or
  (distinct (* 1000000 (charge first)) (* first price-units))
  (distinct (charge (+ first second)) (+ (charge first) (charge second)))
  (and (> first 0) (> price-units 0) (<= (charge first) 0))))
(check-sat)
