/* =============================================================================
   Streakly — migration 004: profile photos
   -----------------------------------------------------------------------------
   Run after 003-chat.sql. Safe to re-run; nothing is dropped.

     Users.PhotoVersion   short code that changes whenever the photo does
                          (NULL = no photo). Part of the photo's web address,
                          so browsers can cache it until it changes.
     UserPhotos           one small photo per user (256×256 JPEG or WebP,
                          at most 100 KB). Deleted automatically with the user.

     sqlcmd -S <server> -d <database> -U <user> -P <password> -f 65001 -i db\004-profile-photos.sql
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

/* --- Users.PhotoVersion --------------------------------------------------- */
IF COL_LENGTH(N'dbo.Users', N'PhotoVersion') IS NULL
    ALTER TABLE dbo.Users ADD PhotoVersion VARCHAR(16) NULL;
GO

/* --- UserPhotos ----------------------------------------------------------- */
IF OBJECT_ID(N'dbo.UserPhotos', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.UserPhotos
    (
        UserId      UNIQUEIDENTIFIER NOT NULL,
        ContentType VARCHAR(20)      NOT NULL,
        ImageData   VARBINARY(MAX)   NOT NULL,
        Version     VARCHAR(16)      NOT NULL,
        UpdatedAt   DATETIME2(3)     NOT NULL CONSTRAINT DF_UserPhotos_UpdatedAt DEFAULT SYSUTCDATETIME(),

        CONSTRAINT PK_UserPhotos PRIMARY KEY CLUSTERED (UserId),
        -- Deleting a user deletes their photo (also via dbo.usp_DeleteUser).
        CONSTRAINT FK_UserPhotos_Users FOREIGN KEY (UserId) REFERENCES dbo.Users (UserId) ON DELETE CASCADE,
        CONSTRAINT CK_UserPhotos_Type  CHECK (ContentType IN ('image/jpeg', 'image/webp')),
        CONSTRAINT CK_UserPhotos_Size  CHECK (DATALENGTH(ImageData) BETWEEN 1 AND 102400)
    );
END
GO

/* --- usp_DeleteUser: same as before; the photo goes with the user ---------- */
CREATE OR ALTER PROCEDURE dbo.usp_DeleteUser
    @UserId UNIQUEIDENTIFIER = NULL,
    @Email  NVARCHAR(256)    = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SET XACT_ABORT ON;

    IF @UserId IS NULL
        SELECT @UserId = UserId FROM dbo.Users WHERE Email = @Email;
    IF @UserId IS NULL
        THROW 50004, N'User not found.', 1;

    BEGIN TRANSACTION;
        DELETE FROM dbo.Messages WHERE SenderId = @UserId OR RecipientId = @UserId;
        -- Cascades to habits, completions, sessions, password resets,
        -- push subscriptions, daily notices and the profile photo.
        DELETE FROM dbo.Users WHERE UserId = @UserId;
    COMMIT;
END
GO

PRINT N'Migration 004 (profile photos) applied.';
GO

-- Turn statement execution back on for this session (in case the database check stopped it).
SET NOEXEC OFF;
GO
