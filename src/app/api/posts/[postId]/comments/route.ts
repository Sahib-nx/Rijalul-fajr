import { NextResponse } from "next/server";
import { getPostComments } from "@/lib/data/community";

export async function GET(
  _request: Request,
  context: { params: Promise<{ postId: string }> }
) {
  try {
    const { postId } = await context.params;
    if (!postId) {
      return NextResponse.json({ comments: [] });
    }
    const comments = await getPostComments(postId);
    return NextResponse.json({ comments });
  } catch (err) {
    console.error("Failed loading post comments:", err);
    return NextResponse.json(
      { error: "Unable to load comments right now." },
      { status: 500 }
    );
  }
}
