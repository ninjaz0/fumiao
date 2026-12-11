; The body comparison used by script-drafts.ts is equality. Text is opaque.
(set-logic ALL)
(declare-sort Text 0)
(declare-datatype Status ((saved) (dirty) (conflict)))
(declare-datatype Backup
  ((absent) (backup (draft Text) (original Text) (base Int) (flag Bool))))
(declare-datatype Session
  ((session (body Text) (last-saved Text) (based-on Int) (seen Int) (status Status))))

(define-fun reopen ((b Backup) (remote Text) (revision Int)) Session
  (ite (or (= b absent) (and (not (flag b)) (= (draft b) remote)))
       (session remote remote revision revision saved)
       (ite (and (not (flag b)) (= (base b) revision))
            (session (draft b) remote (base b) revision dirty)
            (session (draft b) (original b) (base b) revision conflict))))
(define-fun close-draft ((s Session) (edit Text)) Backup
  (ite (= (status s) conflict)
       (backup edit (last-saved s) (based-on s) true)
       (ite (= edit (last-saved s)) absent
            (backup edit (last-saved s) (seen s) false))))

(declare-const prior Backup)
(declare-const remote Text)
(declare-const revision Int)
(declare-const edit Text)
(declare-const later-remote Text)
(declare-const later-revision Int)
(assert (and (<= 1 revision later-revision 2147483647)
             (=> (distinct prior absent) (<= 1 (base prior) revision))))
(define-fun current () Session (reopen prior remote revision))
(define-fun closed () Backup (close-draft current edit))
(define-fun later () Session (reopen closed later-remote later-revision))
(define-fun needs-review () Bool
  (and (distinct prior absent)
       (or (flag prior) (and (distinct (draft prior) remote) (distinct (base prior) revision)))))

; A conflict retains both texts and the original revision through an edit,
; close and another reopen. Since the new backup is flagged, the step repeats.
(assert (or
  (and (= prior absent) (distinct current (session remote remote revision revision saved)))
  (and (distinct prior absent) (distinct (body current) (draft prior)))
  (distinct (= (status current) conflict) needs-review)
  (and needs-review
       (or (distinct closed (backup edit (original prior) (base prior) true))
           (distinct later (session edit (original prior) (base prior) later-revision conflict))))
  (and (distinct prior absent) (not (flag prior)) (= (draft prior) remote)
       (distinct (close-draft current (body current)) absent))
  (and (distinct prior absent) (not (flag prior)) (distinct (draft prior) remote)
       (= (base prior) revision) (distinct (status current) dirty))))
(check-sat)
