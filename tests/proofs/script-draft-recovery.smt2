(set-logic ALL)
(define-sort Text () String)
(declare-datatype Status ((saved) (dirty) (saving) (conflict) (error)))
(declare-datatype Backup
  ((absent) (backup (draft Text) (original Text) (base Int) (flag Bool))))
(declare-datatype Session
  ((session (body Text) (last-saved Text) (based-on Int) (seen Int) (status Status))))
(declare-datatype StorageAction ((none) (clear) (keep) (persist_conflict)))

(define-fun load-action ((b Backup) (remote Text) (r Int)) StorageAction
  (ite (= b absent) none
       (ite (and (not (flag b)) (= (draft b) remote)) clear
            (ite (and (not (flag b)) (= (base b) r)) keep persist_conflict))))
(define-fun reopen ((b Backup) (remote Text) (r Int)) Session
  (let ((action (load-action b remote r)))
    (ite (or (= action none) (= action clear)) (session remote remote r r saved)
         (ite (= action keep) (session (draft b) remote (base b) r dirty)
              (session (draft b) (original b) (base b) r conflict)))))
(define-fun next-backup ((b Backup) (action StorageAction)) Backup
  (ite (= action keep) b (ite (= action persist_conflict) (backup (draft b) (original b) (base b) true) absent)))
(define-fun edit-status ((s Session) (text Text)) Status
  (ite (or (= (status s) conflict) (= (status s) saving)) (status s)
       (ite (= text (last-saved s)) saved dirty)))
(define-fun close-draft ((s Session) (text Text)) Backup
  (ite (= (edit-status s text) conflict)
       (backup text (last-saved s) (based-on s) true)
       (ite (= text (last-saved s)) absent
            (backup text (last-saved s) (seen s) false))))
; A full remote body has been fetched. The input status is the session at reconciliation.
(define-fun rename ((s Session) (remote Text) (r Int)) Session
  (let ((clean (and (distinct (status s) conflict) (= (body s) (last-saved s)))))
    (ite (or clean (= (body s) remote))
         (session remote remote r r saved)
         (ite (and (distinct (status s) conflict) (= (last-saved s) remote))
              (session (body s) remote r r (status s))
              (session (body s) remote (based-on s) r conflict)))))

; Symbolic obligations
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
(check-sat)
(push)
(assert (or
  (and (= prior absent) (distinct current (session remote remote revision revision saved)))
  (and (distinct prior absent) (distinct (body current) (draft prior)))
  (distinct (= (status current) conflict) needs-review)
  (and needs-review
       (or (distinct (next-backup prior (load-action prior remote revision))
                     (backup (draft prior) (original prior) (base prior) true))
           (distinct closed (backup edit (original prior) (base prior) true))
           (distinct later (session edit (original prior) (base prior) later-revision conflict))))
  (and (distinct prior absent) (not (flag prior)) (= (draft prior) remote)
       (distinct (close-draft current (body current)) absent))
  (and (distinct prior absent) (not (flag prior)) (distinct (draft prior) remote)
       (= (base prior) revision) (distinct (status current) dirty))))
(check-sat)
(pop)

(declare-const open-doc Session)
(assert (<= 1 (based-on open-doc) (seen open-doc) revision))
(define-fun renamed () Session (rename open-doc remote revision))
(define-fun pending () Bool (or (= (status open-doc) conflict) (distinct (body open-doc) (last-saved open-doc))))
(define-fun keep-local () Bool (and pending (distinct (body open-doc) remote)))
(define-fun diverged () Bool (and keep-local (or (= (status open-doc) conflict) (distinct (last-saved open-doc) remote))))
(check-sat)
(push)
(assert (or
  (distinct (seen renamed) revision)
  (distinct (last-saved renamed) remote)
  (distinct (body renamed) (ite keep-local (body open-doc) remote))
  (distinct (based-on renamed) (ite diverged (based-on open-doc) revision))
  (distinct (status renamed) (ite diverged conflict (ite keep-local (status open-doc) saved)))
  (and diverged (distinct (reopen (close-draft renamed edit) later-remote later-revision)
                          (session edit remote (based-on open-doc) later-revision conflict)))))
(check-sat)
(pop)

; Counterexample to rebasing every open descendant onto the directory rename revision.
(define-fun witness () Session (rename (session "local" "base" 1 1 saving) "collaborator" 3))
(assert (and (= (status witness) conflict) (= (based-on witness) 1) (distinct (based-on witness) (seen witness))))
(check-sat)
