"""MyTube Telegram Bot integrated with the shared VideoService backend logic."""

import logging
import os
from pathlib import Path
from typing import Optional

from dotenv import load_dotenv
from telegram import Update
from telegram.ext import (
    Application,
    CommandHandler,
    ContextTypes,
    ConversationHandler,
    MessageHandler,
    filters,
)

from app.github_repo import RepoSyncError
from app.schemas import VideoCreate
from app.video_service import DuplicateVideoError, NotFoundError, VideoService, VideoValidationError

load_dotenv(Path(__file__).resolve().parent / ".env", override=False)

logging.basicConfig(
    format="%(asctime)s - %(name)s - %(levelname)s - %(message)s",
    level=logging.INFO,
)
logger = logging.getLogger("mytube.bot")

ASK_URL, ASK_TITLE, ASK_CATEGORY, ASK_DESCRIPTION, ASK_TAGS = range(5)


def get_authorized_user_ids() -> set[int]:
    raw = os.getenv("TELEGRAM_AUTHORIZED_USER_IDS", "").strip()
    ids: set[int] = set()
    for part in raw.split(","):
        cleaned = part.strip()
        if cleaned.isdigit():
            ids.add(int(cleaned))
    return ids


def is_authorized(update: Update) -> bool:
    user = update.effective_user
    if not user:
        return False
    allowed = get_authorized_user_ids()
    return user.id in allowed


async def reject_unauthorized(update: Update) -> None:
    if update.message:
        await update.message.reply_text(
            "Access denied. Your Telegram user ID is not authorized to administer this MyTube library."
        )


def get_service(context: ContextTypes.DEFAULT_TYPE) -> VideoService:
    svc = context.bot_data.get("video_service")
    if svc is None:
        svc = VideoService()
        context.bot_data["video_service"] = svc
    return svc


async def start_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    auth_note = (
        "You are authorized to manage this library."
        if is_authorized(update)
        else "Note: Your Telegram ID is not currently in TELEGRAM_AUTHORIZED_USER_IDS."
    )
    text = (
        "Welcome to MyTube Bot!\n\n"
        "I connect directly to your MyTube backend to manage your personal video library "
        "and sync changes to GitHub.\n\n"
        f"{auth_note}\n\n"
        "Use /help to see all available commands."
    )
    if update.message:
        await update.message.reply_text(text)


async def help_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    text = (
        "Available MyTube Commands:\n"
        "/start - Welcome message and status\n"
        "/help - Show this command list\n"
        "/add [url] - Add a new video (interactive metadata prompts)\n"
        "/list - List videos in your library\n"
        "/search <query> - Search videos by title, description, category, or tags\n"
        "/categories - List available categories\n"
        "/delete <id> - Delete a video by its ID\n"
        "/cancel - Cancel the current /add operation"
    )
    if update.message:
        await update.message.reply_text(text)


async def list_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    if not is_authorized(update):
        await reject_unauthorized(update)
        return

    service = get_service(context)
    try:
        data = await service.list_videos()
        videos = data.get("videos", [])
        if not videos:
            await update.message.reply_text("Your MyTube library is currently empty.")
            return

        lines = ["MyTube Library Videos:\n"]
        for v in videos[:25]:
            lines.append(f"• {v['title']}\n  ID: {v['id']} | {v['platform'].upper()} | {v['category']}")
        if len(videos) > 25:
            lines.append(f"\n...and {len(videos) - 25} more. Use /search <query> to narrow results.")
        await update.message.reply_text("\n".join(lines))
    except Exception as exc:
        await update.message.reply_text(f"Error listing videos: {exc}")


async def categories_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    if not is_authorized(update):
        await reject_unauthorized(update)
        return

    service = get_service(context)
    try:
        data = await service.list_categories()
        cats = [c for c in data.get("categories", []) if c.get("id") != "all"]
        if not cats:
            await update.message.reply_text("No categories configured.")
            return
        lines = ["Available Categories:"]
        for c in cats:
            lines.append(f"• {c['name']} (id: {c['id']})")
        await update.message.reply_text("\n".join(lines))
    except Exception as exc:
        await update.message.reply_text(f"Error loading categories: {exc}")


async def search_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    if not is_authorized(update):
        await reject_unauthorized(update)
        return

    query = " ".join(context.args).strip() if context.args else ""
    if not query:
        await update.message.reply_text("Usage: /search <query>\nExample: /search blender")
        return

    service = get_service(context)
    try:
        data = await service.list_videos(q=query)
        videos = data.get("videos", [])
        if not videos:
            await update.message.reply_text(f"No videos matched '{query}'.")
            return
        lines = [f"Search results for '{query}':\n"]
        for v in videos[:20]:
            lines.append(f"• {v['title']}\n  ID: {v['id']} | {v['category']}")
        await update.message.reply_text("\n".join(lines))
    except Exception as exc:
        await update.message.reply_text(f"Error searching videos: {exc}")


async def delete_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
    if not is_authorized(update):
        await reject_unauthorized(update)
        return

    video_id = context.args[0].strip() if context.args else ""
    if not video_id:
        await update.message.reply_text("Usage: /delete <video_id>\nTip: Use /list to find the video ID.")
        return

    service = get_service(context)
    try:
        deleted_id, _, sync_msg = await service.delete_video(video_id)
        await update.message.reply_text(f"Deleted video '{deleted_id}'.\n{sync_msg}")
    except NotFoundError as exc:
        await update.message.reply_text(str(exc))
    except RepoSyncError as exc:
        await update.message.reply_text(f"Repository update failed: {exc}")
    except Exception as exc:
        await update.message.reply_text(f"Unexpected error: {exc}")


async def _process_url_step(update: Update, context: ContextTypes.DEFAULT_TYPE, url: str) -> int:
    service = get_service(context)
    try:
        info = await service.inspect_url(url)
    except VideoValidationError as exc:
        await update.message.reply_text(f"Invalid URL: {exc}\nPlease send a valid URL or /cancel.")
        return ASK_URL

    if info.duplicate:
        await update.message.reply_text(
            f"Duplicate video detected: '{info.duplicate_title}' (ID: {info.duplicate_id}).\n"
            "Send another URL or /cancel."
        )
        return ASK_URL

    context.user_data["add_video"] = {
        "url": info.url,
        "platform": info.platform,
        "source_id": info.source_id,
        "thumbnail": info.thumbnail,
        "suggested_title": info.title,
    }

    if info.title:
        await update.message.reply_text(
            f"Detected {info.platform.upper()} ({info.source_id}).\n"
            f"Suggested title: {info.title}\n\n"
            "Reply with a custom title, or send /skip to use the suggested title."
        )
    else:
        await update.message.reply_text(
            f"Detected {info.platform.upper()} ({info.source_id}).\n"
            "Please enter the video title:"
        )
    return ASK_TITLE


async def add_start(update: Update, context: ContextTypes.DEFAULT_TYPE) -> int:
    if not is_authorized(update):
        await reject_unauthorized(update)
        return ConversationHandler.END

    context.user_data.pop("add_video", None)
    if context.args:
        return await _process_url_step(update, context, context.args[0].strip())

    await update.message.reply_text(
        "Send the video URL (YouTube, Google Drive, Vimeo, or direct MP4), or /cancel to abort."
    )
    return ASK_URL


async def add_receive_url(update: Update, context: ContextTypes.DEFAULT_TYPE) -> int:
    url = (update.message.text or "").strip()
    return await _process_url_step(update, context, url)


async def add_receive_title(update: Update, context: ContextTypes.DEFAULT_TYPE) -> int:
    draft = context.user_data.get("add_video", {})
    text = (update.message.text or "").strip()
    if text == "/skip":
        title = draft.get("suggested_title", "").strip()
        if not title:
            await update.message.reply_text("No title was auto-detected. Please enter a title:")
            return ASK_TITLE
    else:
        title = text

    draft["title"] = title
    service = get_service(context)
    cat_data = await service.list_categories()
    cats = [c["id"] for c in cat_data.get("categories", []) if c.get("id") != "all"]
    await update.message.reply_text(
        f"Enter category ID (available: {', '.join(cats)}) or send /skip for 'tutorials':"
    )
    return ASK_CATEGORY


async def add_receive_category(update: Update, context: ContextTypes.DEFAULT_TYPE) -> int:
    draft = context.user_data.get("add_video", {})
    text = (update.message.text or "").strip().lower()
    draft["category"] = "tutorials" if text == "/skip" or not text else text
    await update.message.reply_text("Enter a short description, or send /skip:")
    return ASK_DESCRIPTION


async def add_receive_description(update: Update, context: ContextTypes.DEFAULT_TYPE) -> int:
    draft = context.user_data.get("add_video", {})
    text = (update.message.text or "").strip()
    draft["description"] = "" if text == "/skip" else text
    await update.message.reply_text("Enter comma-separated tags (e.g. python, tutorial), or send /skip:")
    return ASK_TAGS


async def add_receive_tags(update: Update, context: ContextTypes.DEFAULT_TYPE) -> int:
    draft = context.user_data.get("add_video", {})
    text = (update.message.text or "").strip()
    tags = [] if text == "/skip" else [t.strip() for t in text.split(",") if t.strip()]

    service = get_service(context)
    try:
        payload = VideoCreate(
            url=draft["url"],
            title=draft["title"],
            description=draft.get("description", ""),
            thumbnail=draft.get("thumbnail", ""),
            category=draft.get("category", "tutorials"),
            tags=tags,
        )
        record, _, sync_msg = await service.add_video(payload)
        await update.message.reply_text(
            f"Video added!\n"
            f"Title: {record.title}\n"
            f"ID: {record.id}\n"
            f"Category: {record.category}\n"
            f"Status: {sync_msg}"
        )
    except (VideoValidationError, DuplicateVideoError) as exc:
        await update.message.reply_text(f"Could not add video: {exc}")
    except RepoSyncError as exc:
        await update.message.reply_text(f"GitHub sync error: {exc}")
    finally:
        context.user_data.pop("add_video", None)

    return ConversationHandler.END


async def cancel_command(update: Update, context: ContextTypes.DEFAULT_TYPE) -> int:
    context.user_data.pop("add_video", None)
    if update.message:
        await update.message.reply_text("Operation cancelled.")
    return ConversationHandler.END


def build_application(token: Optional[str] = None, service: Optional[VideoService] = None) -> Application:
    bot_token = token or os.getenv("TELEGRAM_BOT_TOKEN", "").strip()
    if not bot_token or bot_token.startswith("replace_with"):
        raise RuntimeError("TELEGRAM_BOT_TOKEN must be configured in backend/.env")

    application = Application.builder().token(bot_token).build()
    application.bot_data["video_service"] = service or VideoService()

    add_conv = ConversationHandler(
        entry_points=[CommandHandler("add", add_start)],
        states={
            ASK_URL: [MessageHandler(filters.TEXT & ~filters.COMMAND, add_receive_url)],
            ASK_TITLE: [
                CommandHandler("skip", add_receive_title),
                MessageHandler(filters.TEXT & ~filters.COMMAND, add_receive_title),
            ],
            ASK_CATEGORY: [
                CommandHandler("skip", add_receive_category),
                MessageHandler(filters.TEXT & ~filters.COMMAND, add_receive_category),
            ],
            ASK_DESCRIPTION: [
                CommandHandler("skip", add_receive_description),
                MessageHandler(filters.TEXT & ~filters.COMMAND, add_receive_description),
            ],
            ASK_TAGS: [
                CommandHandler("skip", add_receive_tags),
                MessageHandler(filters.TEXT & ~filters.COMMAND, add_receive_tags),
            ],
        },
        fallbacks=[CommandHandler("cancel", cancel_command)],
    )

    application.add_handler(CommandHandler("start", start_command))
    application.add_handler(CommandHandler("help", help_command))
    application.add_handler(CommandHandler("list", list_command))
    application.add_handler(CommandHandler("categories", categories_command))
    application.add_handler(CommandHandler("search", search_command))
    application.add_handler(CommandHandler("delete", delete_command))
    application.add_handler(add_conv)
    return application


def main() -> None:
    app = build_application()
    logger.info("Starting MyTube Telegram Bot polling...")
    app.run_polling(allowed_updates=Update.ALL_TYPES)


if __name__ == "__main__":
    main()
