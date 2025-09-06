export const metadata = {
    title: 'AI-BOS BFF Demo',
    description: 'Backend for Frontend demonstration',
};

export default function RootLayout({
    children,
}: {
    children: React.ReactNode;
}) {
    return (
        <html lang="en">
            <body>{children}</body>
        </html>
    );
}
