/* =============================================================================
   Streakly — database user for the app (Azure SQL Database)
   -----------------------------------------------------------------------------
   Run ONCE, connected to your app database (not master), signed in as the
   server admin. Creates a login that lives inside this database only
   ("contained user") and can read and write data, but can't change tables,
   create users, or see other databases.

   1. Replace the password below with a long random one (16+ characters, mixing
      upper/lower case, digits and symbols). Avoid ; and } so the connection
      string stays simple.
   2. Run the script.
   3. Use that user name and password in SQL_CONNECTION_STRING.
   ============================================================================= */
IF DB_NAME() IN (N'master', N'model', N'msdb', N'tempdb')
BEGIN
    RAISERROR(N'Connect to your Streakly database first (not %s), then run this script again.', 16, 1, DB_NAME()) WITH NOWAIT;
    SET NOEXEC ON;
END
GO

IF DATABASE_PRINCIPAL_ID(N'streakly_app') IS NULL
    CREATE USER streakly_app WITH PASSWORD = N'REPLACE-with-a-long-random-password-1!';
GO

ALTER ROLE db_datareader ADD MEMBER streakly_app;
ALTER ROLE db_datawriter ADD MEMBER streakly_app;
GO

PRINT N'User streakly_app is ready.';
GO

SET NOEXEC OFF;
GO
