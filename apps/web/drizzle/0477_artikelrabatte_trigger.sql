CREATE TRIGGER article_discounts_audit AFTER INSERT OR UPDATE OR DELETE ON article_discounts
  FOR EACH ROW EXECUTE FUNCTION haben_audit();
--> statement-breakpoint
CREATE TRIGGER article_discounts_no_truncate BEFORE TRUNCATE ON article_discounts
  FOR EACH STATEMENT EXECUTE FUNCTION haben_reject_truncate();