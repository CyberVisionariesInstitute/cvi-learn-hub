export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.17"
  }
  public: {
    Tables: {
      admin_account_events: {
        Row: {
          account_email: string | null
          account_id: string
          account_name: string | null
          action: string
          actor_email: string | null
          actor_id: string
          created_at: string
          details: NonNullable<Json>
          id: string
          outcome: string
          ref_event_id: string | null
          seq: number
        }
        ComputedFields: never
        Insert: {
          account_email?: string | null
          account_id: string
          account_name?: string | null
          action: string
          actor_email?: string | null
          actor_id: string
          created_at?: string
          details?: NonNullable<Json>
          id?: string
          outcome: string
          ref_event_id?: string | null
          seq?: never
        }
        Update: {
          account_email?: string | null
          account_id?: string
          account_name?: string | null
          action?: string
          actor_email?: string | null
          actor_id?: string
          created_at?: string
          details?: NonNullable<Json>
          id?: string
          outcome?: string
          ref_event_id?: string | null
          seq?: never
        }
        Relationships: []
      }
      admin_account_status: {
        Row: {
          changed_at: string
          changed_by: string
          reason: string
          status: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          changed_at?: string
          changed_by: string
          reason?: string
          status: string
          user_id: string
        }
        Update: {
          changed_at?: string
          changed_by?: string
          reason?: string
          status?: string
          user_id?: string
        }
        Relationships: []
      }
      admin_cohort_memberships: {
        Row: {
          cohort_code: string
          id: string
          note: string
          status: string
          updated_at: string
          updated_by: string
          user_id: string
          verified_at: string
          verified_by: string
        }
        ComputedFields: never
        Insert: {
          cohort_code: string
          id?: string
          note: string
          status: string
          updated_at?: string
          updated_by: string
          user_id: string
          verified_at?: string
          verified_by: string
        }
        Update: {
          cohort_code?: string
          id?: string
          note?: string
          status?: string
          updated_at?: string
          updated_by?: string
          user_id?: string
          verified_at?: string
          verified_by?: string
        }
        Relationships: [
          {
            foreignKeyName: "admin_cohort_memberships_cohort_code_fkey"
            columns: ["cohort_code"]
            isOneToOne: false
            referencedRelation: "archive_cohorts"
            referencedColumns: ["code"]
          },
        ]
      }
      archive_cohort_link_events: {
        Row: {
          action: string
          actor_id: string
          assurance: string
          basis: string
          cohort_code: string
          created_at: string
          id: string
          link_id: string
          owner_user_id: string
          reason: string
          record_id: string
          seq: number
          source_value: string | null
          workflow: string
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_id: string
          assurance: string
          basis: string
          cohort_code: string
          created_at?: string
          id?: string
          link_id: string
          owner_user_id: string
          reason: string
          record_id: string
          seq?: never
          source_value?: string | null
          workflow: string
        }
        Update: {
          action?: string
          actor_id?: string
          assurance?: string
          basis?: string
          cohort_code?: string
          created_at?: string
          id?: string
          link_id?: string
          owner_user_id?: string
          reason?: string
          record_id?: string
          seq?: never
          source_value?: string | null
          workflow?: string
        }
        Relationships: [
          {
            foreignKeyName: "archive_cohort_link_events_link_id_fkey"
            columns: ["link_id"]
            isOneToOne: false
            referencedRelation: "archive_cohort_links"
            referencedColumns: ["id"]
          },
        ]
      }
      archive_cohort_links: {
        Row: {
          assurance: string
          basis: string
          cohort_code: string
          id: string
          note: string
          owner_user_id: string
          record_id: string
          source_value: string | null
          status: string
          status_changed_at: string | null
          status_changed_by: string | null
          status_reason: string | null
          verified_at: string
          verified_by: string
          workflow: string
        }
        ComputedFields: never
        Insert: {
          assurance?: string
          basis: string
          cohort_code: string
          id?: string
          note?: string
          owner_user_id: string
          record_id: string
          source_value?: string | null
          status?: string
          status_changed_at?: string | null
          status_changed_by?: string | null
          status_reason?: string | null
          verified_at?: string
          verified_by: string
          workflow: string
        }
        Update: {
          assurance?: string
          basis?: string
          cohort_code?: string
          id?: string
          note?: string
          owner_user_id?: string
          record_id?: string
          source_value?: string | null
          status?: string
          status_changed_at?: string | null
          status_changed_by?: string | null
          status_reason?: string | null
          verified_at?: string
          verified_by?: string
          workflow?: string
        }
        Relationships: [
          {
            foreignKeyName: "archive_cohort_links_cohort_code_fkey"
            columns: ["cohort_code"]
            isOneToOne: false
            referencedRelation: "archive_cohorts"
            referencedColumns: ["code"]
          },
        ]
      }
      archive_cohorts: {
        Row: {
          assurance: string
          code: string
          created_at: string
          created_by: string
          notes: string
          title: string
        }
        ComputedFields: never
        Insert: {
          assurance?: string
          code: string
          created_at?: string
          created_by: string
          notes?: string
          title: string
        }
        Update: {
          assurance?: string
          code?: string
          created_at?: string
          created_by?: string
          notes?: string
          title?: string
        }
        Relationships: []
      }
      archive_export_log: {
        Row: {
          actor_id: string
          archive_bytes: number | null
          archive_sha256: string
          assurance: string
          cohort_code: string | null
          created_at: string
          excluded_count: number | null
          file_count: number
          id: string
          manifest_sha256: string
          record_refs: NonNullable<Json>
          scope: string
          withheld_count: number | null
        }
        ComputedFields: never
        Insert: {
          actor_id: string
          archive_bytes?: number | null
          archive_sha256: string
          assurance?: string
          cohort_code?: string | null
          created_at?: string
          excluded_count?: number | null
          file_count: number
          id?: string
          manifest_sha256: string
          record_refs?: NonNullable<Json>
          scope: string
          withheld_count?: number | null
        }
        Update: {
          actor_id?: string
          archive_bytes?: number | null
          archive_sha256?: string
          assurance?: string
          cohort_code?: string | null
          created_at?: string
          excluded_count?: number | null
          file_count?: number
          id?: string
          manifest_sha256?: string
          record_refs?: NonNullable<Json>
          scope?: string
          withheld_count?: number | null
        }
        Relationships: []
      }
      assignments: {
        Row: {
          assigned_by: string | null
          created_at: string
          id: string
          is_test: boolean
          scenario_code: string
          scenario_package_id: string
          scenario_version: string
          state: string
          updated_at: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          assigned_by?: string | null
          created_at?: string
          id?: string
          is_test?: boolean
          scenario_code: string
          scenario_package_id: string
          scenario_version: string
          state?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          assigned_by?: string | null
          created_at?: string
          id?: string
          is_test?: boolean
          scenario_code?: string
          scenario_package_id?: string
          scenario_version?: string
          state?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "assignments_scenario_package_id_fkey"
            columns: ["scenario_package_id"]
            isOneToOne: false
            referencedRelation: "scenario_packages"
            referencedColumns: ["id"]
          },
        ]
      }
      audit_log: {
        Row: {
          action: string
          actor_id: string | null
          assignment_id: string | null
          created_at: string
          detail: NonNullable<Json>
          id: string
          project_id: string | null
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_id?: string | null
          assignment_id?: string | null
          created_at?: string
          detail?: NonNullable<Json>
          id?: string
          project_id?: string | null
        }
        Update: {
          action?: string
          actor_id?: string | null
          assignment_id?: string | null
          created_at?: string
          detail?: NonNullable<Json>
          id?: string
          project_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "audit_log_assignment_id_fkey"
            columns: ["assignment_id"]
            isOneToOne: false
            referencedRelation: "assignments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "audit_log_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      checkpoints: {
        Row: {
          completed_at: string | null
          created_at: string
          id: string
          owner_id: string
          project_id: string
          review_state: string
          reviewer_id: string | null
          reviewer_notes: string | null
          rubric: NonNullable<Json>
          stage: string
          student_state: string
          updated_at: string
          week: number
        }
        ComputedFields: never
        Insert: {
          completed_at?: string | null
          created_at?: string
          id?: string
          owner_id: string
          project_id: string
          review_state?: string
          reviewer_id?: string | null
          reviewer_notes?: string | null
          rubric?: NonNullable<Json>
          stage: string
          student_state?: string
          updated_at?: string
          week: number
        }
        Update: {
          completed_at?: string | null
          created_at?: string
          id?: string
          owner_id?: string
          project_id?: string
          review_state?: string
          reviewer_id?: string | null
          reviewer_notes?: string | null
          rubric?: NonNullable<Json>
          stage?: string
          student_state?: string
          updated_at?: string
          week?: number
        }
        Relationships: [
          {
            foreignKeyName: "checkpoints_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      defense_records: {
        Row: {
          assignment_id: string | null
          created_at: string
          finalized_at: string | null
          id: string
          max_points: number
          outcome: string
          owner_id: string
          panel_questions: NonNullable<Json>
          presentation_notes: string
          project_id: string
          reviewer_id: string | null
          scheduled_at: string | null
          scores: NonNullable<Json>
          total_points: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          assignment_id?: string | null
          created_at?: string
          finalized_at?: string | null
          id?: string
          max_points?: number
          outcome?: string
          owner_id: string
          panel_questions?: NonNullable<Json>
          presentation_notes?: string
          project_id: string
          reviewer_id?: string | null
          scheduled_at?: string | null
          scores?: NonNullable<Json>
          total_points?: number
          updated_at?: string
        }
        Update: {
          assignment_id?: string | null
          created_at?: string
          finalized_at?: string | null
          id?: string
          max_points?: number
          outcome?: string
          owner_id?: string
          panel_questions?: NonNullable<Json>
          presentation_notes?: string
          project_id?: string
          reviewer_id?: string | null
          scheduled_at?: string | null
          scores?: NonNullable<Json>
          total_points?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "defense_records_assignment_id_fkey"
            columns: ["assignment_id"]
            isOneToOne: false
            referencedRelation: "assignments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "defense_records_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: true
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      evidence_items: {
        Row: {
          body: string | null
          created_at: string
          id: string
          owner_id: string
          payload: NonNullable<Json>
          project_id: string
          stage: string
          title: string
          week: number | null
        }
        ComputedFields: never
        Insert: {
          body?: string | null
          created_at?: string
          id?: string
          owner_id: string
          payload?: NonNullable<Json>
          project_id: string
          stage: string
          title: string
          week?: number | null
        }
        Update: {
          body?: string | null
          created_at?: string
          id?: string
          owner_id?: string
          payload?: NonNullable<Json>
          project_id?: string
          stage?: string
          title?: string
          week?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "evidence_items_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      hidden_events: {
        Row: {
          acknowledged_at: string | null
          activated_at: string | null
          activated_by: string | null
          assignment_id: string
          created_at: string
          event_key: string
          id: string
          instructor_notes: string | null
          student_brief: string
          title: string
        }
        ComputedFields: never
        Insert: {
          acknowledged_at?: string | null
          activated_at?: string | null
          activated_by?: string | null
          assignment_id: string
          created_at?: string
          event_key: string
          id?: string
          instructor_notes?: string | null
          student_brief: string
          title: string
        }
        Update: {
          acknowledged_at?: string | null
          activated_at?: string | null
          activated_by?: string | null
          assignment_id?: string
          created_at?: string
          event_key?: string
          id?: string
          instructor_notes?: string | null
          student_brief?: string
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "hidden_events_assignment_id_fkey"
            columns: ["assignment_id"]
            isOneToOne: false
            referencedRelation: "assignments"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          created_at: string
          display_name: string | null
          email: string | null
          id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          display_name?: string | null
          email?: string | null
          id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          display_name?: string | null
          email?: string | null
          id?: string
          updated_at?: string
        }
        Relationships: []
      }
      project_revisions: {
        Row: {
          created_at: string
          id: string
          note: string | null
          owner_id: string
          project_id: string
          revision: number
          state: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          note?: string | null
          owner_id: string
          project_id: string
          revision: number
          state: NonNullable<Json>
        }
        Update: {
          created_at?: string
          id?: string
          note?: string | null
          owner_id?: string
          project_id?: string
          revision?: number
          state?: NonNullable<Json>
        }
        Relationships: [
          {
            foreignKeyName: "project_revisions_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      projects: {
        Row: {
          assignment_id: string
          created_at: string
          id: string
          owner_id: string
          revision: number
          scenario_code: string
          scenario_version: string
          state: NonNullable<Json>
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          assignment_id: string
          created_at?: string
          id?: string
          owner_id: string
          revision?: number
          scenario_code: string
          scenario_version: string
          state?: NonNullable<Json>
          updated_at?: string
        }
        Update: {
          assignment_id?: string
          created_at?: string
          id?: string
          owner_id?: string
          revision?: number
          scenario_code?: string
          scenario_version?: string
          state?: NonNullable<Json>
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "projects_assignment_id_fkey"
            columns: ["assignment_id"]
            isOneToOne: true
            referencedRelation: "assignments"
            referencedColumns: ["id"]
          },
        ]
      }
      scenario_packages: {
        Row: {
          answer_guidance: NonNullable<Json>
          calibration: NonNullable<Json>
          code: string
          created_at: string
          created_by: string | null
          difficulty_score: number | null
          id: string
          package: NonNullable<Json>
          status: string
          title: string
          updated_at: string
          version: string
        }
        ComputedFields: never
        Insert: {
          answer_guidance?: NonNullable<Json>
          calibration?: NonNullable<Json>
          code: string
          created_at?: string
          created_by?: string | null
          difficulty_score?: number | null
          id?: string
          package?: NonNullable<Json>
          status?: string
          title: string
          updated_at?: string
          version: string
        }
        Update: {
          answer_guidance?: NonNullable<Json>
          calibration?: NonNullable<Json>
          code?: string
          created_at?: string
          created_by?: string | null
          difficulty_score?: number | null
          id?: string
          package?: NonNullable<Json>
          status?: string
          title?: string
          updated_at?: string
          version?: string
        }
        Relationships: []
      }
      scenario_student_views: {
        Row: {
          brief: string
          constraints: NonNullable<Json>
          created_at: string
          id: string
          organization: string
          requirements: NonNullable<Json>
          scenario_code: string
          scenario_package_id: string
          scenario_version: string
          updated_at: string
          workloads: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          brief: string
          constraints?: NonNullable<Json>
          created_at?: string
          id?: string
          organization: string
          requirements?: NonNullable<Json>
          scenario_code: string
          scenario_package_id: string
          scenario_version: string
          updated_at?: string
          workloads?: NonNullable<Json>
        }
        Update: {
          brief?: string
          constraints?: NonNullable<Json>
          created_at?: string
          id?: string
          organization?: string
          requirements?: NonNullable<Json>
          scenario_code?: string
          scenario_package_id?: string
          scenario_version?: string
          updated_at?: string
          workloads?: NonNullable<Json>
        }
        Relationships: [
          {
            foreignKeyName: "scenario_student_views_scenario_package_id_fkey"
            columns: ["scenario_package_id"]
            isOneToOne: false
            referencedRelation: "scenario_packages"
            referencedColumns: ["id"]
          },
        ]
      }
      stage_feedback: {
        Row: {
          assignment_id: string | null
          body: string
          created_at: string
          id: string
          mark: string
          owner_id: string
          project_id: string
          reviewer_id: string
          stage_group: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          assignment_id?: string | null
          body?: string
          created_at?: string
          id?: string
          mark?: string
          owner_id: string
          project_id: string
          reviewer_id: string
          stage_group: string
          updated_at?: string
        }
        Update: {
          assignment_id?: string | null
          body?: string
          created_at?: string
          id?: string
          mark?: string
          owner_id?: string
          project_id?: string
          reviewer_id?: string
          stage_group?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "stage_feedback_assignment_id_fkey"
            columns: ["assignment_id"]
            isOneToOne: false
            referencedRelation: "assignments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stage_feedback_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      submissions: {
        Row: {
          defense_notes: string | null
          id: string
          owner_id: string
          project_id: string
          review_state: string
          reviewer_id: string | null
          reviewer_notes: string | null
          rubric: NonNullable<Json>
          snapshot: NonNullable<Json>
          submitted_at: string
        }
        ComputedFields: never
        Insert: {
          defense_notes?: string | null
          id?: string
          owner_id: string
          project_id: string
          review_state?: string
          reviewer_id?: string | null
          reviewer_notes?: string | null
          rubric?: NonNullable<Json>
          snapshot: NonNullable<Json>
          submitted_at?: string
        }
        Update: {
          defense_notes?: string | null
          id?: string
          owner_id?: string
          project_id?: string
          review_state?: string
          reviewer_id?: string | null
          reviewer_notes?: string | null
          rubric?: NonNullable<Json>
          snapshot?: NonNullable<Json>
          submitted_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "submissions_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: true
            referencedRelation: "projects"
            referencedColumns: ["id"]
          },
        ]
      }
      user_roles: {
        Row: {
          created_at: string
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
      w11_actions: {
        Row: {
          action_type: string
          actor_kind: string
          actor_user_id: string | null
          attempt_id: string
          created_at: string
          id: string
          idempotency_key: string
          request_hash: string
          result: NonNullable<Json>
          seq: number
        }
        ComputedFields: never
        Insert: {
          action_type: string
          actor_kind?: string
          actor_user_id?: string | null
          attempt_id: string
          created_at?: string
          id?: string
          idempotency_key: string
          request_hash: string
          result: NonNullable<Json>
          seq: number
        }
        Update: {
          action_type?: string
          actor_kind?: string
          actor_user_id?: string | null
          attempt_id?: string
          created_at?: string
          id?: string
          idempotency_key?: string
          request_hash?: string
          result?: NonNullable<Json>
          seq?: number
        }
        Relationships: [
          {
            foreignKeyName: "w11_actions_attempt_id_fkey"
            columns: ["attempt_id"]
            isOneToOne: false
            referencedRelation: "w11_attempts"
            referencedColumns: ["id"]
          },
        ]
      }
      w11_attempts: {
        Row: {
          action_seq: number
          archived_at: string | null
          cohort_label: string | null
          created_at: string
          id: string
          learner: NonNullable<Json>
          owner_user_id: string
          reset_reason: string | null
          seed_version: string
          state: NonNullable<Json>
          state_revision: number
          status: string
          supersedes_attempt_id: string | null
          text_revision: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          action_seq?: number
          archived_at?: string | null
          cohort_label?: string | null
          created_at?: string
          id?: string
          learner?: NonNullable<Json>
          owner_user_id: string
          reset_reason?: string | null
          seed_version: string
          state: NonNullable<Json>
          state_revision?: number
          status?: string
          supersedes_attempt_id?: string | null
          text_revision?: number
          updated_at?: string
        }
        Update: {
          action_seq?: number
          archived_at?: string | null
          cohort_label?: string | null
          created_at?: string
          id?: string
          learner?: NonNullable<Json>
          owner_user_id?: string
          reset_reason?: string | null
          seed_version?: string
          state?: NonNullable<Json>
          state_revision?: number
          status?: string
          supersedes_attempt_id?: string | null
          text_revision?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "w11_attempts_supersedes_attempt_id_fkey"
            columns: ["supersedes_attempt_id"]
            isOneToOne: false
            referencedRelation: "w11_attempts"
            referencedColumns: ["id"]
          },
        ]
      }
      w11_evidence: {
        Row: {
          attempt_id: string
          captured_revision: number
          content_hash: string
          created_at: string
          evidence_key: string
          id: string
          mission: string
          slot: string
          snapshot: NonNullable<Json>
          title: string
        }
        ComputedFields: never
        Insert: {
          attempt_id: string
          captured_revision: number
          content_hash: string
          created_at?: string
          evidence_key: string
          id?: string
          mission: string
          slot: string
          snapshot: NonNullable<Json>
          title: string
        }
        Update: {
          attempt_id?: string
          captured_revision?: number
          content_hash?: string
          created_at?: string
          evidence_key?: string
          id?: string
          mission?: string
          slot?: string
          snapshot?: NonNullable<Json>
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "w11_evidence_attempt_id_fkey"
            columns: ["attempt_id"]
            isOneToOne: false
            referencedRelation: "w11_attempts"
            referencedColumns: ["id"]
          },
        ]
      }
      w11_reset_log: {
        Row: {
          actor_kind: string
          actor_user_id: string
          created_at: string
          id: string
          idempotency_key: string
          new_attempt_id: string
          old_attempt_id: string
          owner_user_id: string
          reason: string
        }
        ComputedFields: never
        Insert: {
          actor_kind: string
          actor_user_id: string
          created_at?: string
          id?: string
          idempotency_key: string
          new_attempt_id: string
          old_attempt_id: string
          owner_user_id: string
          reason: string
        }
        Update: {
          actor_kind?: string
          actor_user_id?: string
          created_at?: string
          id?: string
          idempotency_key?: string
          new_attempt_id?: string
          old_attempt_id?: string
          owner_user_id?: string
          reason?: string
        }
        Relationships: [
          {
            foreignKeyName: "w11_reset_log_new_attempt_id_fkey"
            columns: ["new_attempt_id"]
            isOneToOne: false
            referencedRelation: "w11_attempts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "w11_reset_log_old_attempt_id_fkey"
            columns: ["old_attempt_id"]
            isOneToOne: false
            referencedRelation: "w11_attempts"
            referencedColumns: ["id"]
          },
        ]
      }
      w11_reviews: {
        Row: {
          attempt_id: string
          created_at: string
          feedback: string
          id: string
          instructor_id: string
          scores: NonNullable<Json>
          text_revision: number
        }
        ComputedFields: never
        Insert: {
          attempt_id: string
          created_at?: string
          feedback?: string
          id?: string
          instructor_id: string
          scores?: NonNullable<Json>
          text_revision: number
        }
        Update: {
          attempt_id?: string
          created_at?: string
          feedback?: string
          id?: string
          instructor_id?: string
          scores?: NonNullable<Json>
          text_revision?: number
        }
        Relationships: [
          {
            foreignKeyName: "w11_reviews_attempt_id_fkey"
            columns: ["attempt_id"]
            isOneToOne: false
            referencedRelation: "w11_attempts"
            referencedColumns: ["id"]
          },
        ]
      }
      w12_attempts: {
        Row: {
          content: NonNullable<Json>
          created_at: string
          exec_option: string
          id: string
          owner_user_id: string
          presenter_selected: boolean
          presenter_selected_at: string | null
          presenter_selected_by: string | null
          source_captured_at: string
          source_snapshot: NonNullable<Json>
          source_snapshot_hash: string
          source_state_revision: number
          source_text_revision: number
          source_w11_attempt_id: string | null
          status: string
          text_revision: number
          updated_at: string
          volunteer_status: string
        }
        ComputedFields: never
        Insert: {
          content?: NonNullable<Json>
          created_at?: string
          exec_option?: string
          id?: string
          owner_user_id: string
          presenter_selected?: boolean
          presenter_selected_at?: string | null
          presenter_selected_by?: string | null
          source_captured_at?: string
          source_snapshot?: NonNullable<Json>
          source_snapshot_hash?: string
          source_state_revision?: number
          source_text_revision?: number
          source_w11_attempt_id?: string | null
          status?: string
          text_revision?: number
          updated_at?: string
          volunteer_status?: string
        }
        Update: {
          content?: NonNullable<Json>
          created_at?: string
          exec_option?: string
          id?: string
          owner_user_id?: string
          presenter_selected?: boolean
          presenter_selected_at?: string | null
          presenter_selected_by?: string | null
          source_captured_at?: string
          source_snapshot?: NonNullable<Json>
          source_snapshot_hash?: string
          source_state_revision?: number
          source_text_revision?: number
          source_w11_attempt_id?: string | null
          status?: string
          text_revision?: number
          updated_at?: string
          volunteer_status?: string
        }
        Relationships: [
          {
            foreignKeyName: "w12_attempts_source_w11_attempt_id_fkey"
            columns: ["source_w11_attempt_id"]
            isOneToOne: false
            referencedRelation: "w11_attempts"
            referencedColumns: ["id"]
          },
        ]
      }
      w12_reviews: {
        Row: {
          attempt_id: string
          created_at: string
          feedback: string
          id: string
          instructor_id: string
          scores: NonNullable<Json>
          text_revision: number
        }
        ComputedFields: never
        Insert: {
          attempt_id: string
          created_at?: string
          feedback?: string
          id?: string
          instructor_id: string
          scores?: NonNullable<Json>
          text_revision?: number
        }
        Update: {
          attempt_id?: string
          created_at?: string
          feedback?: string
          id?: string
          instructor_id?: string
          scores?: NonNullable<Json>
          text_revision?: number
        }
        Relationships: [
          {
            foreignKeyName: "w12_reviews_attempt_id_fkey"
            columns: ["attempt_id"]
            isOneToOne: false
            referencedRelation: "w12_attempts"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      account_access_blocked: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      admin_account_assessment: {
        Args: { _actor: string; _user: string }
        Returns: Json
      }
      admin_account_counts: { Args: { _user: string }; Returns: Json }
      admin_account_detail: {
        Args: { _actor: string; _user: string }
        Returns: Json
      }
      admin_account_preview: {
        Args: { _actor: string; _user: string }
        Returns: Json
      }
      admin_assert_admin: { Args: { _actor: string }; Returns: undefined }
      admin_begin_account_deletion: {
        Args: {
          _actor: string
          _att: Json
          _fingerprint: string
          _typed: string
          _user: string
        }
        Returns: string
      }
      admin_directory: { Args: { _actor: string }; Returns: Json }
      admin_finish_account_deletion: {
        Args: { _actor: string; _error: string; _event: string }
        Returns: Json
      }
      admin_log_event: {
        Args: {
          _action: string
          _actor: string
          _details: Json
          _outcome: string
          _ref: string
          _user: string
        }
        Returns: string
      }
      admin_record_signin_step: {
        Args: {
          _actor: string
          _blocked: boolean
          _error: string
          _ok: boolean
          _ref: string
          _user: string
        }
        Returns: string
      }
      admin_set_account_status: {
        Args: {
          _actor: string
          _reason: string
          _status: string
          _user: string
        }
        Returns: string
      }
      admin_set_cohort_membership: {
        Args: {
          _actor: string
          _cohort: string
          _note: string
          _status: string
          _user: string
        }
        Returns: string
      }
      archive_assert_admin: { Args: { _actor: string }; Returns: undefined }
      archive_create_cohort: {
        Args: { _actor: string; _code: string; _notes: string; _title: string }
        Returns: undefined
      }
      archive_log_export: {
        Args: {
          _actor: string
          _archive_bytes: number
          _archive_sha256: string
          _cohort_code: string
          _excluded_count: number
          _export_id: string
          _file_count: number
          _manifest_sha256: string
          _record_refs: Json
          _scope: string
          _withheld_count: number
        }
        Returns: undefined
      }
      archive_verify_links: {
        Args: {
          _actor: string
          _basis: string
          _cohort_code: string
          _note: string
          _records: Json
        }
        Returns: number
      }
      archive_withdraw_link: {
        Args: {
          _actor: string
          _reason: string
          _record: string
          _workflow: string
        }
        Returns: undefined
      }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      is_staff: { Args: { _user_id: string }; Returns: boolean }
      owns_assignment: {
        Args: { _assignment_id: string; _user_id: string }
        Returns: boolean
      }
      w11_commit_command: {
        Args: {
          p_action_type: string
          p_actor: string
          p_actor_kind: string
          p_attempt: string
          p_expected_revision: number
          p_hash: string
          p_idem: string
          p_new_seq: number
          p_new_state: Json
          p_result: Json
        }
        Returns: Json
      }
      w11_reset_attempt: {
        Args: {
          p_actor: string
          p_actor_kind: string
          p_attempt: string
          p_expected_revision: number
          p_idem: string
          p_reason: string
          p_seed_state: Json
        }
        Returns: Json
      }
    }
    Enums: {
      app_role: "student" | "instructor" | "admin"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      app_role: ["student", "instructor", "admin"],
    },
  },
} as const
