/* =============================================================================
   Streakly — migration 002: sign-in and push notifications
   -----------------------------------------------------------------------------
   Run after schema.sql. Safe to re-run; nothing is dropped.

     Users                    + FailedLoginCount, LockedUntil (lock after repeated wrong passwords)
     Sessions                 sign-in sessions (only a hash of the cookie token is stored)
     PasswordResets           one-time password-reset links (hash only, 1 hour)
     PushSubscriptions        each browser/phone that turned notifications on
     DailyCompletionNotices   makes sure a user's "finished the day" push goes out once per day

     sqlcmd -S <server> -d <database> -U <user> -P <password> -f 65001 -i db\002-accounts-and-push.sql
   ============================================================================= */

SET NOCOUNT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
GO

-- Run this connected to YOUR app database (in Azure SQL: the database you created;
-- on SQL Server: e.g. Streakly). It never switches databases itself, because
-- Azure SQL Database doesn't support USE. Stops if you're connected to a system database.
IF DB_NAME() IN (N'master', N'model', N'msdb', N'tempdb')
BEGIN
    RAISERROR(N'Connect to your Streakly database first (not %s), then run this script again.', 16, 1, DB_NAME()) WITH NOWAIT;
    SET NOEXEC ON;   -- skip every following batch
END
GO

/* --- Users: login lockout ------------------------------------------------- */
IF COL_LENGTH(N'dbo.Users', N'FailedLoginCount') IS NULL
    ALTER TABLE dbo.Users ADD FailedLoginCount INT NOT NULL
        CONSTRAINT DF_Users_FailedLoginCount DEFAULT 0;
GO
IF COL_LENGTH(N'dbo.Users', N'LockedUntil') IS NULL
    ALTER TABLE dbo.Users ADD LockedUntil DATETIME2(0) NULL;
GO

/* --- Sessions --------------------------------------------------------------
   The browser holds a random token in an HttpOnly cookie; only its SHA-256
   hash is stored, so a leaked table can't be used to sign in.               */
IF OBJECT_ID(N'dbo.Sessions', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.Sessions
    (
        TokenHash  BINARY(32)       NOT NULL,
        UserId     UNIQUEIDENTIFIER NOT NULL,
        CreatedAt  DATETIME2(0)     NOT NULL CONSTRAINT DF_Sessions_CreatedAt DEFAULT SYSUTCDATETIME(),
        ExpiresAt  DATETIME2(0)     NOT NULL,
        UserAgent  NVARCHAR(300)    NULL,

        CONSTRAINT PK_Sessions PRIMARY KEY CLUSTERED (TokenHash),
        CONSTRAINT FK_Sessions_Users FOREIGN KEY (UserId)
            REFERENCES dbo.Users (UserId) ON DELETE CASCADE
    );
    CREATE NONCLUSTERED INDEX IX_Sessions_UserId ON dbo.Sessions (UserId);
    CREATE NONCLUSTERED INDEX IX_Sessions_ExpiresAt ON dbo.Sessions (ExpiresAt);
END
GO

/* --- Password resets ------------------------------------------------------ */
IF OBJECT_ID(N'dbo.PasswordResets', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.PasswordResets
    (
        TokenHash  BINARY(32)       NOT NULL,
        UserId     UNIQUEIDENTIFIER NOT NULL,
        CreatedAt  DATETIME2(0)     NOT NULL CONSTRAINT DF_PasswordResets_CreatedAt DEFAULT SYSUTCDATETIME(),
        ExpiresAt  DATETIME2(0)     NOT NULL,
        UsedAt     DATETIME2(0)     NULL,

        CONSTRAINT PK_PasswordResets PRIMARY KEY CLUSTERED (TokenHash),
        CONSTRAINT FK_PasswordResets_Users FOREIGN KEY (UserId)
            REFERENCES dbo.Users (UserId) ON DELETE CASCADE
    );
    CREATE NONCLUSTERED INDEX IX_PasswordResets_UserId ON dbo.PasswordResets (UserId);
END
GO

/* --- Push subscriptions ----------------------------------------------------
   One row per browser/phone. Endpoints are long URLs, so uniqueness is
   enforced on a SHA-256 of the endpoint (computed by SQL Server).           */
IF OBJECT_ID(N'dbo.PushSubscriptions', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.PushSubscriptions
    (
        SubscriptionId INT IDENTITY(1, 1) NOT NULL,
        UserId         UNIQUEIDENTIFIER   NOT NULL,
        Endpoint       NVARCHAR(2048)     NOT NULL,
        EndpointHash   AS CAST(HASHBYTES('SHA2_256', Endpoint) AS BINARY(32)) PERSISTED,
        P256dh         VARCHAR(200)       NOT NULL,   -- browser's public key (base64url)
        Auth           VARCHAR(100)       NOT NULL,   -- auth secret (base64url)
        UserAgent      NVARCHAR(300)      NULL,
        CreatedAt      DATETIME2(0)       NOT NULL CONSTRAINT DF_PushSubscriptions_CreatedAt DEFAULT SYSUTCDATETIME(),
        LastSuccessAt  DATETIME2(0)       NULL,
        FailureCount   INT                NOT NULL CONSTRAINT DF_PushSubscriptions_FailureCount DEFAULT 0,

        CONSTRAINT PK_PushSubscriptions PRIMARY KEY CLUSTERED (SubscriptionId),
        CONSTRAINT FK_PushSubscriptions_Users FOREIGN KEY (UserId)
            REFERENCES dbo.Users (UserId) ON DELETE CASCADE
    );
    CREATE UNIQUE NONCLUSTERED INDEX UQ_PushSubscriptions_EndpointHash ON dbo.PushSubscriptions (EndpointHash);
    CREATE NONCLUSTERED INDEX IX_PushSubscriptions_UserId ON dbo.PushSubscriptions (UserId);
END
GO

/* --- One "finished the day" broadcast per user per day -------------------- */
IF OBJECT_ID(N'dbo.DailyCompletionNotices', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.DailyCompletionNotices
    (
        UserId     UNIQUEIDENTIFIER NOT NULL,
        Day        DATE             NOT NULL,
        SentAt     DATETIME2(0)     NOT NULL CONSTRAINT DF_DailyCompletionNotices_SentAt DEFAULT SYSUTCDATETIME(),
        Recipients INT              NOT NULL CONSTRAINT DF_DailyCompletionNotices_Recipients DEFAULT 0,

        CONSTRAINT PK_DailyCompletionNotices PRIMARY KEY CLUSTERED (UserId, Day),
        CONSTRAINT FK_DailyCompletionNotices_Users FOREIGN KEY (UserId)
            REFERENCES dbo.Users (UserId) ON DELETE CASCADE
    );
END
GO

PRINT N'Migration 002 (accounts and push) applied.';
GO

-- Turn statement execution back on for this session (in case the database check stopped it).
SET NOEXEC OFF;
GO
