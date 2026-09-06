import { NextResponse } from "next/server";

export async function POST(request: Request) {
  const body = await request.json();

  const url = body.url;

  return NextResponse.json({
    success: true,
    message: "URL received successfully",
    url: url,
  });
}