'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useAuthStore } from '@/store/authStore';
import toast from 'react-hot-toast';
import { Mail, Lock, Eye, EyeOff, Loader2 } from 'lucide-react';

const loginSchema = z.object({
  email: z.string().email('Please enter a valid email'),
  password: z.string().min(1, 'Password is required'),
  remember: z.boolean().optional(),
});

type LoginForm = z.infer<typeof loginSchema>;

export default function LoginPage() {
  const router = useRouter();
  const { login, isLoading } = useAuthStore();
  const [error, setError] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<LoginForm>({
    resolver: zodResolver(loginSchema),
    defaultValues: { remember: true },
  });

  const onSubmit = async (data: LoginForm) => {
    setError('');
    try {
      await login(data.email, data.password);
      toast.success('Welcome back!');
      router.replace('/');
    } catch (err: any) {
      const message = err.response?.data?.message || 'Login failed';
      setError(message);
    }
  };

  return (
    <div className="rounded-3xl border border-white/70 bg-white/95 p-10 shadow-[0_25px_60px_-15px_rgba(15,76,129,0.25)] backdrop-blur-sm sm:p-12">
      <div className="mb-8 flex justify-center">
        <Image
          src="/images/logo.png"
          alt="Metfold Sheet Metal"
          width={420}
          height={110}
          priority
          className="h-20 w-auto sm:h-24"
        />
      </div>

      <div className="mb-8 text-center">
        <h1 className="text-3xl font-bold tracking-tight text-steel-900 sm:text-4xl">
          Welcome back!
        </h1>
        <p className="mt-2 text-sm text-steel-500 sm:text-base">
          Please sign in to your account to continue
        </p>
      </div>

      {error && (
        <div className="mb-5 rounded-xl border border-red-100 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit(onSubmit)} className="space-y-5">
        <div>
          <label
            htmlFor="email"
            className="mb-2 block text-sm font-semibold text-steel-800"
          >
            Email address
          </label>
          <div className="relative">
            <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-4 text-steel-400">
              <Mail className="h-5 w-5" strokeWidth={1.75} />
            </div>
            <input
              id="email"
              type="email"
              autoComplete="email"
              placeholder="Enter your email address"
              className={`block w-full rounded-xl border bg-white py-3.5 pl-12 pr-4 text-sm placeholder:text-steel-400 focus:outline-none focus:ring-2 ${
                errors.email
                  ? 'border-red-400 focus:border-red-500 focus:ring-red-200'
                  : 'border-steel-200 focus:border-brand-500 focus:ring-brand-100'
              }`}
              {...register('email')}
            />
          </div>
          {errors.email && (
            <p className="mt-1 text-xs text-red-600">{errors.email.message}</p>
          )}
        </div>

        <div>
          <label
            htmlFor="password"
            className="mb-2 block text-sm font-semibold text-steel-800"
          >
            Password
          </label>
          <div className="relative">
            <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-4 text-steel-400">
              <Lock className="h-5 w-5" strokeWidth={1.75} />
            </div>
            <input
              id="password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="current-password"
              placeholder="Enter your password"
              className={`block w-full rounded-xl border bg-white py-3.5 pl-12 pr-12 text-sm placeholder:text-steel-400 focus:outline-none focus:ring-2 ${
                errors.password
                  ? 'border-red-400 focus:border-red-500 focus:ring-red-200'
                  : 'border-steel-200 focus:border-brand-500 focus:ring-brand-100'
              }`}
              {...register('password')}
            />
            <button
              type="button"
              onClick={() => setShowPassword(!showPassword)}
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              className="absolute inset-y-0 right-0 flex items-center pr-4 text-steel-400 transition-colors hover:text-steel-600"
            >
              {showPassword ? (
                <EyeOff className="h-5 w-5" strokeWidth={1.75} />
              ) : (
                <Eye className="h-5 w-5" strokeWidth={1.75} />
              )}
            </button>
          </div>
          {errors.password && (
            <p className="mt-1 text-xs text-red-600">
              {errors.password.message}
            </p>
          )}
        </div>

        <div className="flex items-center justify-between text-sm">
          <label className="flex cursor-pointer items-center gap-2 select-none">
            <input
              type="checkbox"
              className="h-4 w-4 rounded border-steel-300 text-brand-600 accent-brand-600 focus:ring-brand-500"
              {...register('remember')}
            />
            <span className="text-steel-700">Remember me</span>
          </label>
          <Link
            href="/forgot-password"
            className="font-semibold text-brand-600 transition-colors hover:text-brand-700"
          >
            Forgot password?
          </Link>
        </div>

        <button
          type="submit"
          disabled={isLoading}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#1a66c2] via-[#0a4d9f] to-[#0c3b7a] py-4 text-base font-semibold text-white shadow-lg shadow-brand-900/25 transition-all hover:brightness-110 hover:shadow-xl focus:outline-none focus:ring-2 focus:ring-brand-500 focus:ring-offset-2 disabled:opacity-70"
        >
          {isLoading ? (
            <Loader2 className="h-5 w-5 animate-spin" />
          ) : (
            <Lock className="h-5 w-5" strokeWidth={2} />
          )}
          <span>Sign In</span>
        </button>
      </form>
    </div>
  );
}
