"use client";

import { useState } from "react";

export default function Home() {
  const [url, setUrl] = useState("");
  const [isScanning, setIsScanning] = useState(false);
  const [message, setMessage] = useState("");

  const handleScan = async () => {
    if (url.trim() === "") {
      alert("Please enter a website URL.");
      return;
    }

    setIsScanning(true);
    setMessage("");

    try {
      const response = await fetch("/api/scan", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          url: url,
        }),
      });

      const data = await response.json();

      setMessage(data.message);
    } catch (error) {
      setMessage("Something went wrong.");
    } finally {
      setIsScanning(false);
    }
  };

  return (
    <main className="min-h-screen bg-white">
      {/* Navbar */}
      <nav className="flex items-center justify-between border-b px-8 py-5">
        <h1 className="text-xl font-bold text-black">
          AccessAI
        </h1>

        <button className="rounded-lg bg-black px-5 py-2 text-white">
          Login
        </button>
      </nav>

      {/* Hero Section */}
      <section className="flex min-h-[80vh] flex-col items-center justify-center px-6 text-center">
        <h2 className="max-w-3xl text-5xl font-bold tracking-tight text-black">
          Make Your Website More Accessible
        </h2>

        <p className="mt-6 max-w-2xl text-lg text-gray-600">
          Scan your website for accessibility issues and get
          simple, actionable recommendations to fix them.
        </p>

        {/* URL Input */}
        <div className="mt-10 flex w-full max-w-2xl gap-3">
          <input
            type="url"
            placeholder="https://yourwebsite.com"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            disabled={isScanning}
            className="flex-1 rounded-lg border border-gray-300 px-4 py-3 text-black outline-none placeholder:text-gray-400 focus:border-black focus:ring-2 disabled:bg-gray-100"
          />

          <button
            onClick={handleScan}
            disabled={isScanning}
            className="rounded-lg bg-black px-6 py-3 font-medium text-white disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isScanning ? "Scanning..." : "Scan Website"}
          </button>
        </div>

        {/* Backend Response */}
        {message && (
          <p className="mt-5 text-sm text-gray-600">
            {message}
          </p>
        )}
      </section>
    </main>
  );
}